import type {
  App,
  EventRef,
  TAbstractFile,
  TFile,
  WorkspaceLeaf,
} from "obsidian";

import type { ReadingPosition } from "./model";
import type { ReadingStateStore } from "./store";
import {
  clearPluginTimeout,
  type PluginTimerHandle,
  setPluginTimeout,
} from "./timers";
import type { TrackedView } from "./tracker";
import {
  detectDeepLink,
  selectReusableLeaf,
  type LeafCandidate,
  type OpenContext,
  type RestoreDecision,
} from "./workspace-policy";

const ATTACH_RETRIES = 30;
const ATTACH_RETRY_DELAY_MS = 100;
const PDF_USER_SCROLL_EVENTS = ["wheel", "pointerdown", "touchstart"] as const;
const PDF_RESTORE_STABLE_MS = 5000;
const PDF_RESTORE_DEADLINE_MS = 12000;
const PDF_RESTORE_RECHECK_MS = 250;
const PDF_RESTORE_MAX_APPLIES = 8;
const PDF_PAGE_OFFSET_TOLERANCE = 0.1;

type TrackerFactory = (leaf: WorkspaceLeaf) => TrackedView | null;

interface PendingDeepLinkReuse {
  token: number;
  reusableLeaf: WorkspaceLeaf;
  path: string;
}

interface PendingPdfRestore {
  token: number;
  generation: number;
  leaf: WorkspaceLeaf;
  path: string;
  position: ReadingPosition;
  deadlineAt: number;
  applyCount: number;
  timer: PluginTimerHandle | null;
  deadlineTimer: PluginTimerHandle | null;
  intentTarget: EventTarget | null;
}

export interface WorkspaceCoordinatorOptions {
  windowTarget?: EventTarget | null;
  readFile?: (file: TFile) => Promise<string>;
  onTrackerChange?: (tracker: TrackedView | null) => void;
  onTrackerUpdate?: (tracker: TrackedView, position?: ReadingPosition) => void;
  onDebug?: (event: string, details: Record<string, unknown>) => void;
  requestAnimationFrame?: (callback: () => void) => number;
  cancelAnimationFrame?: (handle: number) => void;
}

export class WorkspaceCoordinator {
  private tracker: TrackedView | null = null;
  private attachGeneration = 0;
  private retryTimer: PluginTimerHandle | null = null;
  private isHandlingSynchronousReuse = false;
  private reuseOperationToken = 0;
  private pendingDeepLinkReuse: PendingDeepLinkReuse | null = null;
  private pdfRestoreToken = 0;
  private pendingPdfRestore: PendingPdfRestore | null = null;
  private started = false;
  private stopped = false;
  private readonly eventCleanups: Array<() => void> = [];
  private readonly detachedLeaves = new WeakSet<WorkspaceLeaf>();
  private readonly deletedPaths = new Set<string>();
  private readonly openedPathByLeaf = new WeakMap<WorkspaceLeaf, string>();
  private readonly leafIds = new WeakMap<WorkspaceLeaf, string>();
  private nextLeafId = 1;
  private readonly windowTarget: EventTarget | null;
  private readonly requestAnimationFrame: ((callback: () => void) => number) | null;
  private readonly cancelAnimationFrame: ((handle: number) => void) | null;
  private scrollFrame: number | null = null;
  private readonly onScrollBound = (): void => this.onScroll();
  private readonly onPdfUserScrollIntentBound = (): void => this.onPdfUserScrollIntent();
  private readonly onBlurBound = (): void => this.captureCurrent(true);
  private readonly onBeforeUnloadBound = (): void => this.captureCurrent(true);

  constructor(
    private readonly app: App,
    private readonly store: ReadingStateStore,
    private readonly createTracker: TrackerFactory,
    private readonly options: WorkspaceCoordinatorOptions = {},
  ) {
    this.windowTarget = options.windowTarget === undefined
      ? (typeof window === "undefined" ? null : window)
      : options.windowTarget;
    this.requestAnimationFrame = options.requestAnimationFrame
      ?? (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function"
        ? null
        : (callback) => window.requestAnimationFrame(callback));
    this.cancelAnimationFrame = options.cancelAnimationFrame
      ?? (typeof window === "undefined" || typeof window.cancelAnimationFrame !== "function"
        ? null
        : (handle) => window.cancelAnimationFrame(handle));
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    this.debug("coordinator.started", this.workspaceSnapshot());

    this.registerWorkspaceEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (this.isHandlingSynchronousReuse) return;
        if (leaf && leaf === this.pendingDeepLinkReuse?.reusableLeaf) return;
        this.debug("workspace.active-leaf-change", {
          leaf: this.describeLeaf(leaf),
          ...this.workspaceSnapshot(),
        });
        this.scheduleAttach(leaf && this.isSupportedLeaf(leaf) ? leaf : undefined);
      }),
    );
    this.registerWorkspaceEvent(
      this.app.workspace.on("file-open", (file) => {
        this.debug("workspace.file-open", {
          path: file?.path ?? null,
          ...this.workspaceSnapshot(),
        });
        this.scheduleAttachForFile(file);
      }),
    );
    this.registerWorkspaceEvent(
      this.app.workspace.on("layout-change", () => {
        if (this.isHandlingSynchronousReuse || this.isExpectedReuseWorkspaceEvent()) return;
        this.debug("workspace.layout-change", this.workspaceSnapshot());
        this.scheduleAttach();
      }),
    );
    this.registerVaultEvent(
      this.app.vault.on("rename", (file, oldPath) => this.onRename(file, oldPath)),
    );
    this.registerVaultEvent(
      this.app.vault.on("delete", (file) => this.onDelete(file)),
    );
    this.windowTarget?.addEventListener("blur", this.onBlurBound);
    this.windowTarget?.addEventListener("beforeunload", this.onBeforeUnloadBound);
  }

  scheduleAttach(leaf?: WorkspaceLeaf | null): void {
    if (this.stopped) return;
    this.invalidateDeepLinkReuse();
    const targetLeaf = leaf ?? this.app.workspace.getMostRecentLeaf();
    this.debug("schedule.attach", {
      requestedLeaf: this.describeLeaf(leaf ?? null),
      targetLeaf: this.describeLeaf(targetLeaf),
      currentTracker: this.describeTracker(this.tracker),
      pendingPdfRestore: this.pendingPdfRestore?.path ?? null,
      ...this.workspaceSnapshot(),
    });
    const keepPendingPdfRestore = this.shouldKeepPendingPdfRestore(targetLeaf);
    if (this.pendingPdfRestore) {
      this.flushStore();
      if (!keepPendingPdfRestore) this.cancelPendingPdfRestore();
    } else {
      this.captureCurrent(true);
    }
    this.cancelRetry();
    const generation = ++this.attachGeneration;
    if (keepPendingPdfRestore && this.pendingPdfRestore) {
      this.pendingPdfRestore.generation = generation;
      this.armPendingPdfStability(this.pendingPdfRestore);
    }
    if (!targetLeaf || this.detachedLeaves.has(targetLeaf)) {
      this.detachTracker();
      return;
    }

    const path = this.getLeafPath(targetLeaf);
    if (path && this.deletedPaths.has(path)) {
      this.detachTracker();
      return;
    }
    if (
      path
      && this.isSupportedLeaf(targetLeaf)
      && this.store.getData().settings.reuseOpenTabs
    ) {
      const reusableLeaf = this.findReusableLeaf(targetLeaf, path);
      if (reusableLeaf) {
        const context = this.getOpenContext(targetLeaf);
        this.reuseLeaf(targetLeaf, reusableLeaf, path, generation, context);
        return;
      }
    }

    this.detachTracker();
    this.tryAttach(targetLeaf, generation, 0, true);
  }

  captureCurrent(immediate: boolean, position?: ReadingPosition): void {
    if (immediate) this.cancelScheduledScroll();
    const tracker = this.tracker;
    if (!tracker) return;
    // Closing a leaf can destroy its scroll DOM before active-leaf-change fires.
    if (!this.isLeafInWorkspace(tracker.leaf)) {
      if (immediate) this.flushStore();
      return;
    }
    const leafPath = this.getLeafPath(tracker.leaf);
    if (leafPath && leafPath !== tracker.file.path) {
      if (immediate) this.flushStore();
      return;
    }
    if (this.matchesPendingPdfRestore(tracker)) {
      if (immediate) this.flushStore();
      return;
    }
    const path = leafPath ?? tracker.file.path;
    if (this.deletedPaths.has(path) || this.deletedPaths.has(tracker.file.path)) return;
    this.store.savePosition(path, position ?? tracker.read());
    if (immediate) this.flushStore();
  }

  resetCurrentProgress(): void {
    const tracker = this.tracker;
    if (!tracker) return;
    const path = this.getLeafPath(tracker.leaf) ?? tracker.file.path;
    if (this.deletedPaths.has(path)) return;
    this.cancelPendingPdfRestore();
    tracker.scrollTop();
    this.store.resetPosition(path);
    this.options.onTrackerUpdate?.(tracker);
    this.flushStore();
  }

  getCurrentTracker(): TrackedView | null {
    return this.tracker;
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.debug("coordinator.stopping", {
      currentTracker: this.describeTracker(this.tracker),
    });
    this.captureCurrent(false);
    this.stopped = true;
    this.started = false;
    this.invalidateDeepLinkReuse();
    this.cancelPendingPdfRestore();
    this.attachGeneration += 1;
    this.cancelRetry();
    this.detachTracker();
    for (const cleanup of this.eventCleanups.splice(0)) cleanup();
    this.windowTarget?.removeEventListener("blur", this.onBlurBound);
    this.windowTarget?.removeEventListener("beforeunload", this.onBeforeUnloadBound);
    await this.store.flush();
    this.debug("coordinator.stopped");
  }

  private tryAttach(
    leaf: WorkspaceLeaf,
    generation: number,
    attempt: number,
    consumeOpen: boolean,
  ): void {
    if (
      this.stopped
      || generation !== this.attachGeneration
      || this.detachedLeaves.has(leaf)
      || !this.isLeafInWorkspace(leaf)
    ) {
      return;
    }

    const tracker = this.createTracker(leaf);
    if (!tracker) {
      if (attempt === 0 || attempt === ATTACH_RETRIES) {
        this.debug("tracker.unavailable", {
          attempt,
          leaf: this.describeLeaf(leaf),
        });
      }
      if (attempt < ATTACH_RETRIES && this.isSupportedLeaf(leaf)) {
        this.retryTimer = setPluginTimeout(() => {
          this.retryTimer = null;
          this.tryAttach(leaf, generation, attempt + 1, consumeOpen);
        }, ATTACH_RETRY_DELAY_MS);
      } else {
        this.options.onTrackerChange?.(null);
      }
      return;
    }

    const path = tracker.file.path;
    this.debug("tracker.created", {
      attempt,
      path,
      kind: tracker.kind,
      leaf: this.describeLeaf(leaf),
    });
    if (this.deletedPaths.has(path)) return;
    const isNewOpen = consumeOpen && this.openedPathByLeaf.get(leaf) !== path;
    if (
      isNewOpen
      && tracker.kind === "markdown"
      && tracker.contentSnapshot
      && this.options.readFile
    ) {
      void this.attachMarkdownWhenContentReady(leaf, tracker, generation, attempt, consumeOpen);
      return;
    }
    this.finishAttach(tracker, generation, consumeOpen, isNewOpen);
  }

  private async attachMarkdownWhenContentReady(
    leaf: WorkspaceLeaf,
    tracker: TrackedView,
    generation: number,
    attempt: number,
    consumeOpen: boolean,
  ): Promise<void> {
    let expectedContent: string;
    try {
      expectedContent = await this.options.readFile?.(tracker.file) ?? "";
    } catch (error) {
      this.debug("tracker.content-read-failed", {
        attempt,
        path: tracker.file.path,
        error: error instanceof Error ? error.message : String(error),
      });
      this.retryAttach(leaf, generation, attempt, consumeOpen);
      return;
    }

    if (
      this.stopped
      || generation !== this.attachGeneration
      || this.detachedLeaves.has(leaf)
      || !this.isLeafInWorkspace(leaf)
    ) {
      return;
    }

    const latest = this.createTracker(leaf);
    const actualContent = latest?.kind === "markdown"
      ? latest.contentSnapshot?.()
      : undefined;
    if (
      !latest
      || latest.kind !== "markdown"
      || latest.file.path !== tracker.file.path
      || actualContent !== expectedContent
    ) {
      this.debug("tracker.content-not-ready", {
        attempt,
        path: tracker.file.path,
        currentPath: latest?.file.path ?? null,
        expectedLength: expectedContent.length,
        actualLength: actualContent?.length ?? null,
      });
      this.retryAttach(leaf, generation, attempt, consumeOpen);
      return;
    }

    this.debug("tracker.content-ready", {
      attempt,
      path: latest.file.path,
      contentLength: actualContent.length,
    });
    this.finishAttach(latest, generation, consumeOpen, true);
  }

  private retryAttach(
    leaf: WorkspaceLeaf,
    generation: number,
    attempt: number,
    consumeOpen: boolean,
  ): void {
    if (attempt < ATTACH_RETRIES && this.isSupportedLeaf(leaf)) {
      this.retryTimer = setPluginTimeout(() => {
        this.retryTimer = null;
        this.tryAttach(leaf, generation, attempt + 1, consumeOpen);
      }, ATTACH_RETRY_DELAY_MS);
      return;
    }
    this.options.onTrackerChange?.(null);
  }

  private finishAttach(
    tracker: TrackedView,
    generation: number,
    consumeOpen: boolean,
    isNewOpen: boolean,
  ): void {
    const leaf = tracker.leaf;
    const path = tracker.file.path;
    if (
      this.stopped
      || generation !== this.attachGeneration
      || this.detachedLeaves.has(leaf)
      || !this.isLeafInWorkspace(leaf)
      || this.getLeafPath(leaf) !== path
    ) {
      return;
    }
    if (isNewOpen) {
      const decision = this.getRestoreDecision(path, this.getOpenContext(leaf));
      this.debug("restore.decision", {
        path,
        kind: tracker.kind,
        decision: decision.type,
        savedProgress: decision.type === "restore" ? decision.position.progress : null,
      });
      if (
        decision.type === "restore"
        && decision.position.kind === "pdf"
        && tracker.kind === "pdf"
      ) {
        if (!isPdfNativePageJump(tracker.read(), decision.position)) {
          this.beginPendingPdfRestore(leaf, path, decision.position, generation, tracker);
          this.replayPendingPdfRestore(tracker, generation);
        }
      } else {
        this.applyRestoreDecision(tracker, decision);
      }
      this.openedPathByLeaf.set(leaf, path);
    } else if (!consumeOpen) {
      this.openedPathByLeaf.set(leaf, path);
    }
    if (!isNewOpen) this.replayPendingPdfRestore(tracker, generation);

    this.mountTracker(tracker);
  }

  private getOpenContext(leaf: WorkspaceLeaf): OpenContext {
    return {
      state: leaf.getViewState().state,
      eState: leaf.getEphemeralState() as Record<string, unknown>,
    };
  }

  private getRestoreDecision(path: string, context: OpenContext): RestoreDecision {
    return this.store.consumeOpen(path, detectDeepLink(context));
  }

  private applyRestoreDecision(tracker: TrackedView, decision: RestoreDecision): void {
    if (decision.type === "top") {
      tracker.scrollTop();
      this.store.savePosition(tracker.file.path, tracker.read());
      return;
    }
    if (decision.type === "restore" && decision.position.kind === tracker.kind) {
      tracker.restore(decision.position);
    }
  }

  private reuseLeaf(
    duplicateLeaf: WorkspaceLeaf,
    reusableLeaf: WorkspaceLeaf,
    path: string,
    generation: number,
    context: OpenContext,
  ): void {
    if (detectDeepLink(context)) {
      void this.reuseLeafWithDeepLink(
        duplicateLeaf,
        reusableLeaf,
        path,
        generation,
        context,
      );
      return;
    }

    this.runSynchronousReuse(() => {
      this.app.workspace.setActiveLeaf(reusableLeaf, { focus: true });
      this.tryDetachDuplicate(duplicateLeaf, reusableLeaf, path);
    });

    this.attachReusableLeaf(reusableLeaf, path, generation);
  }

  private async reuseLeafWithDeepLink(
    duplicateLeaf: WorkspaceLeaf,
    reusableLeaf: WorkspaceLeaf,
    path: string,
    generation: number,
    context: OpenContext,
  ): Promise<void> {
    const token = ++this.reuseOperationToken;
    this.pendingDeepLinkReuse = { token, reusableLeaf, path };
    try {
      try {
        const transfer = this.runSynchronousReuse(() => {
          this.app.workspace.setActiveLeaf(reusableLeaf, { focus: true });
          return reusableLeaf.setViewState(duplicateLeaf.getViewState(), context.eState);
        });
        await transfer;
      } catch (error) {
        console.error("阅读目标转移失败", error);
        if (this.isDeepLinkReuseCurrent(token, generation) && this.isLeafInWorkspace(duplicateLeaf)) {
          this.pendingDeepLinkReuse = null;
          this.runSynchronousReuse(() => {
            this.app.workspace.setActiveLeaf(duplicateLeaf, { focus: true });
            this.detachTracker();
            this.tryAttach(duplicateLeaf, generation, 0, true);
          });
        }
        return;
      }

      if (!this.isDeepLinkReuseCurrent(token, generation)) return;
      this.pendingDeepLinkReuse = null;
      this.store.consumeOpen(path, true);
      this.runSynchronousReuse(() => {
        this.tryDetachDuplicate(duplicateLeaf, reusableLeaf, path);
        this.detachTracker();
        this.tryAttach(reusableLeaf, generation, 0, false);
      });
    } finally {
      if (this.pendingDeepLinkReuse?.token === token) {
        this.pendingDeepLinkReuse = null;
      }
    }
  }

  private isDeepLinkReuseCurrent(token: number, generation: number): boolean {
    const pending = this.pendingDeepLinkReuse;
    return !this.stopped
      && pending?.token === token
      && generation === this.attachGeneration
      && this.app.workspace.getMostRecentLeaf() === pending.reusableLeaf
      && this.isLeafInWorkspace(pending.reusableLeaf);
  }

  private isExpectedReuseWorkspaceEvent(file?: TFile | null): boolean {
    const pending = this.pendingDeepLinkReuse;
    if (!pending || this.app.workspace.getMostRecentLeaf() !== pending.reusableLeaf) {
      return false;
    }
    return !file || file.path === pending.path;
  }

  private invalidateDeepLinkReuse(): void {
    this.reuseOperationToken += 1;
    this.pendingDeepLinkReuse = null;
  }

  private runSynchronousReuse<T>(action: () => T): T {
    const previous = this.isHandlingSynchronousReuse;
    this.isHandlingSynchronousReuse = true;
    try {
      return action();
    } finally {
      this.isHandlingSynchronousReuse = previous;
    }
  }

  private attachReusableLeaf(
    reusableLeaf: WorkspaceLeaf,
    path: string,
    generation: number,
  ): void {
    if (this.tracker?.leaf === reusableLeaf && this.tracker.file.path === path) {
      this.options.onTrackerChange?.(this.tracker);
      this.options.onTrackerUpdate?.(this.tracker);
      return;
    }

    this.detachTracker();
    this.tryAttach(reusableLeaf, generation, 0, false);
  }

  private tryDetachDuplicate(
    duplicateLeaf: WorkspaceLeaf,
    reusableLeaf: WorkspaceLeaf,
    path: string,
  ): boolean {
    if (
      duplicateLeaf === reusableLeaf
      || this.detachedLeaves.has(duplicateLeaf)
      || !this.isLeafInWorkspace(duplicateLeaf)
      || this.getLeafPath(duplicateLeaf) !== path
    ) {
      return false;
    }
    try {
      duplicateLeaf.detach();
      this.detachedLeaves.add(duplicateLeaf);
      return true;
    } catch (error) {
      console.error("重复标签页关闭失败", error);
      return false;
    }
  }

  private findReusableLeaf(currentLeaf: WorkspaceLeaf, path: string): WorkspaceLeaf | null {
    const candidates = new Map<string, WorkspaceLeaf>();
    const policyCandidates: LeafCandidate[] = [];
    this.app.workspace.iterateRootLeaves((leaf) => {
      if (!this.isSupportedLeaf(leaf)) return;
      const id = this.getLeafId(leaf);
      candidates.set(id, leaf);
      policyCandidates.push({
        id,
        path: this.getLeafPath(leaf),
        detached: this.detachedLeaves.has(leaf),
      });
    });
    const selectedId = selectReusableLeaf(this.getLeafId(currentLeaf), path, policyCandidates);
    return selectedId ? candidates.get(selectedId) ?? null : null;
  }

  private getLeafId(leaf: WorkspaceLeaf): string {
    const existing = this.leafIds.get(leaf);
    if (existing) return existing;
    const id = `reading-progress-leaf-${this.nextLeafId++}`;
    this.leafIds.set(leaf, id);
    return id;
  }

  private getLeafPath(leaf: WorkspaceLeaf): string | null {
    const view = leaf.view as typeof leaf.view & { file?: TFile | null };
    return typeof view.file?.path === "string" ? view.file.path : null;
  }

  private scheduleAttachForFile(file: TFile | null): void {
    if (
      this.isHandlingSynchronousReuse
      || this.isExpectedReuseWorkspaceEvent(file)
    ) {
      return;
    }
    if (file) this.deletedPaths.delete(file.path);
    const leaf = this.app.workspace.getMostRecentLeaf();
    if (!leaf) {
      this.scheduleAttach(null);
      return;
    }
    if (!file || this.getLeafPath(leaf) === file.path) this.scheduleAttach(leaf);
  }

  private onScroll(): void {
    if (!this.requestAnimationFrame) {
      this.processScroll();
      return;
    }
    if (this.scrollFrame !== null) return;
    this.scrollFrame = this.requestAnimationFrame(() => {
      this.scrollFrame = null;
      this.processScroll();
    });
  }

  private processScroll(): void {
    const tracker = this.tracker;
    if (!tracker) return;
    const path = this.getLeafPath(tracker.leaf) ?? tracker.file.path;
    if (this.deletedPaths.has(path)) return;
    if (this.matchesPendingPdfRestore(tracker)) {
      const pending = this.pendingPdfRestore;
      const currentPosition = tracker.read();
      if (pending && !this.isPendingPdfRestoreContextValid(pending)) {
        this.releasePendingPdfRestore(pending);
        const activeTracker = this.tracker ?? tracker;
        const activePosition = activeTracker === tracker ? currentPosition : activeTracker.read();
        this.captureCurrent(false, activePosition);
        this.options.onTrackerUpdate?.(activeTracker, activePosition);
        return;
      }
      if (pending && isPdfNativePageJump(currentPosition, pending.position)) {
        this.releasePendingPdfRestore(pending);
        const activeTracker = this.tracker ?? tracker;
        const activePosition = activeTracker === tracker ? currentPosition : activeTracker.read();
        this.captureCurrent(false, activePosition);
        this.options.onTrackerUpdate?.(activeTracker, activePosition);
        return;
      }
      if (pending && !isPdfRestoreTarget(currentPosition, pending.position)) {
        this.replayPendingPdfRestore(tracker, pending.generation);
      }
      this.options.onTrackerUpdate?.(tracker, currentPosition);
      return;
    }
    const currentPosition = tracker.read();
    this.captureCurrent(false, currentPosition);
    this.options.onTrackerUpdate?.(tracker, currentPosition);
  }

  private onPdfUserScrollIntent(): void {
    const pending = this.pendingPdfRestore;
    if (!pending) return;
    const latestTracker = this.createTracker(pending.leaf);
    if (
      latestTracker
      && latestTracker.kind === "pdf"
      && latestTracker.file.path === pending.path
      && this.tracker?.scrollEl !== latestTracker.scrollEl
    ) {
      this.detachTracker();
      this.mountTracker(latestTracker);
    }
    this.cancelPendingPdfRestore();
  }

  private beginPendingPdfRestore(
    leaf: WorkspaceLeaf,
    path: string,
    position: ReadingPosition,
    generation: number,
    tracker: TrackedView,
  ): void {
    const token = ++this.pdfRestoreToken;
    const pending: PendingPdfRestore = {
      token,
      generation,
      leaf,
      path,
      position: { ...position },
      deadlineAt: Date.now() + PDF_RESTORE_DEADLINE_MS,
      applyCount: 0,
      timer: null,
      deadlineTimer: null,
      intentTarget: null,
    };
    this.pendingPdfRestore = pending;
    this.refreshPendingPdfIntentTarget(pending, tracker.scrollEl);
    pending.deadlineTimer = setPluginTimeout(() => {
      if (this.pendingPdfRestore?.token === token) this.releasePendingPdfRestore(pending);
    }, PDF_RESTORE_DEADLINE_MS);
  }

  private replayPendingPdfRestore(tracker: TrackedView, generation: number): void {
    const pending = this.pendingPdfRestore;
    if (
      !pending
      || pending.generation !== generation
      || pending.leaf !== tracker.leaf
      || pending.path !== tracker.file.path
      || tracker.kind !== "pdf"
    ) {
      return;
    }
    if (!this.isPendingPdfRestoreContextValid(pending)) {
      this.releasePendingPdfRestore(pending);
      return;
    }
    if (pending.applyCount >= PDF_RESTORE_MAX_APPLIES) return;
    this.refreshPendingPdfIntentTarget(pending, tracker.scrollEl);
    tracker.restore(pending.position);
    pending.applyCount += 1;
    this.armPendingPdfStability(pending);
  }

  private armPendingPdfStability(
    pending: PendingPdfRestore,
    requestedDelay = PDF_RESTORE_STABLE_MS,
  ): void {
    if (pending.timer !== null) clearPluginTimeout(pending.timer);
    const remaining = pending.deadlineAt - Date.now();
    if (remaining <= 0) {
      this.releasePendingPdfRestore(pending);
      return;
    }
    const token = pending.token;
    const generation = pending.generation;
    pending.timer = setPluginTimeout(() => {
      if (this.pendingPdfRestore?.token !== token) return;
      pending.timer = null;
      if (pending.generation !== generation) {
        this.armPendingPdfStability(pending);
        return;
      }
      this.verifyPendingPdfStability(pending);
    }, Math.min(requestedDelay, remaining));
  }

  private verifyPendingPdfStability(pending: PendingPdfRestore): void {
    if (
      this.pendingPdfRestore !== pending
      || !this.isPendingPdfRestoreContextValid(pending)
    ) {
      this.releasePendingPdfRestore(pending);
      return;
    }

    const latestTracker = this.createTracker(pending.leaf);
    if (!latestTracker) {
      this.armPendingPdfStability(pending, PDF_RESTORE_RECHECK_MS);
      return;
    }
    if (
      latestTracker.kind !== "pdf"
      || latestTracker.file.path !== pending.path
    ) {
      this.cancelPendingPdfRestore();
      return;
    }

    const current = this.tracker;
    if (
      !current
      || current.leaf !== pending.leaf
      || current.scrollEl !== latestTracker.scrollEl
    ) {
      if (isPdfNativePageJump(latestTracker.read(), pending.position)) {
        this.releasePendingPdfRestore(pending);
        return;
      }
      this.detachTracker();
      this.replayPendingPdfRestore(latestTracker, pending.generation);
      this.mountTracker(latestTracker);
      if (pending.applyCount >= PDF_RESTORE_MAX_APPLIES) {
        this.armPendingPdfStability(pending);
      }
      return;
    }

    if (isPdfRestoreTarget(current.read(), pending.position)) {
      this.cancelPendingPdfRestore();
      return;
    }
    if (pending.applyCount < PDF_RESTORE_MAX_APPLIES) {
      this.replayPendingPdfRestore(current, pending.generation);
    } else {
      this.armPendingPdfStability(pending);
    }
  }

  private matchesPendingPdfRestore(tracker: TrackedView): boolean {
    const pending = this.pendingPdfRestore;
    if (!pending || tracker.kind !== "pdf" || pending.leaf !== tracker.leaf) return false;
    return tracker.file.path === pending.path;
  }

  private shouldKeepPendingPdfRestore(leaf: WorkspaceLeaf | null): boolean {
    const pending = this.pendingPdfRestore;
    if (
      !pending
      || !leaf
      || pending.leaf !== leaf
      || !this.isLeafInWorkspace(leaf)
      || detectDeepLink(this.getOpenContext(leaf))
    ) {
      return false;
    }
    const path = this.getLeafPath(leaf);
    return path === null || path === pending.path;
  }

  private isPendingPdfRestoreContextValid(pending: PendingPdfRestore): boolean {
    if (
      Date.now() >= pending.deadlineAt
      || !this.isLeafInWorkspace(pending.leaf)
      || this.app.workspace.getMostRecentLeaf() !== pending.leaf
      || detectDeepLink(this.getOpenContext(pending.leaf))
    ) {
      return false;
    }
    const path = this.getLeafPath(pending.leaf);
    return path === null || path === pending.path;
  }

  private refreshPendingPdfIntentTarget(
    pending: PendingPdfRestore,
    fallback: EventTarget,
  ): void {
    const view = pending.leaf.view as typeof pending.leaf.view & {
      containerEl?: EventTarget;
    };
    const target = view.containerEl ?? fallback;
    if (target === pending.intentTarget) return;
    if (pending.intentTarget) {
      for (const eventName of PDF_USER_SCROLL_EVENTS) {
        pending.intentTarget.removeEventListener(eventName, this.onPdfUserScrollIntentBound);
      }
    }
    pending.intentTarget = target;
    for (const eventName of PDF_USER_SCROLL_EVENTS) {
      target.addEventListener(eventName, this.onPdfUserScrollIntentBound, { passive: true });
    }
  }

  private releasePendingPdfRestore(pending: PendingPdfRestore): void {
    if (this.pendingPdfRestore !== pending) return;
    if (
      this.isLeafInWorkspace(pending.leaf)
      && this.app.workspace.getMostRecentLeaf() === pending.leaf
      && this.getLeafPath(pending.leaf) === pending.path
    ) {
      const latestTracker = this.createTracker(pending.leaf);
      if (
        latestTracker
        && latestTracker.kind === "pdf"
        && latestTracker.file.path === pending.path
        && this.tracker?.scrollEl !== latestTracker.scrollEl
      ) {
        this.detachTracker();
        this.mountTracker(latestTracker);
      }
    }
    this.cancelPendingPdfRestore();
  }

  private cancelPendingPdfRestore(): void {
    const pending = this.pendingPdfRestore;
    this.pdfRestoreToken += 1;
    this.pendingPdfRestore = null;
    if (!pending) return;
    if (pending.timer !== null) clearPluginTimeout(pending.timer);
    if (pending.deadlineTimer !== null) clearPluginTimeout(pending.deadlineTimer);
    if (pending.intentTarget) {
      for (const eventName of PDF_USER_SCROLL_EVENTS) {
        pending.intentTarget.removeEventListener(eventName, this.onPdfUserScrollIntentBound);
      }
    }
  }

  private isSupportedLeaf(leaf: WorkspaceLeaf): boolean {
    const type = leaf.view.getViewType();
    if (type === "markdown") return true;
    const path = this.getLeafPath(leaf);
    return type === "pdf" && path?.toLowerCase().endsWith(".pdf") === true;
  }

  private detachTracker(): void {
    this.cancelScheduledScroll();
    const tracker = this.tracker;
    if (!tracker) return;
    this.debug("tracker.detached", this.describeTracker(tracker) ?? {});
    tracker.scrollEl.removeEventListener("scroll", this.onScrollBound);
    tracker.clearMark();
    this.tracker = null;
    this.options.onTrackerChange?.(null);
  }

  private mountTracker(tracker: TrackedView): void {
    this.tracker = tracker;
    tracker.scrollEl.addEventListener("scroll", this.onScrollBound, { passive: true });
    this.debug("tracker.mounted", this.describeTracker(tracker) ?? {});
    this.options.onTrackerChange?.(tracker);
    this.options.onTrackerUpdate?.(tracker);
  }

  private cancelScheduledScroll(): void {
    if (this.scrollFrame === null) return;
    this.cancelAnimationFrame?.(this.scrollFrame);
    this.scrollFrame = null;
  }

  private debug(event: string, details: Record<string, unknown> = {}): void {
    try {
      this.options.onDebug?.(event, details);
    } catch (error) {
      console.error("阅读进度调试事件记录失败", error);
    }
  }

  private workspaceSnapshot(): Record<string, unknown> {
    const rootLeaves: Array<Record<string, unknown>> = [];
    this.app.workspace.iterateRootLeaves((leaf) => {
      const description = this.describeLeaf(leaf);
      if (description) rootLeaves.push(description);
    });
    return {
      mostRecentLeaf: this.describeLeaf(this.app.workspace.getMostRecentLeaf()),
      rootLeaves,
    };
  }

  private describeLeaf(leaf: WorkspaceLeaf | null): Record<string, unknown> | null {
    if (!leaf) return null;
    return {
      type: leaf.view.getViewType(),
      path: this.getLeafPath(leaf),
      supported: this.isSupportedLeaf(leaf),
      inWorkspace: this.isLeafInWorkspace(leaf),
    };
  }

  private describeTracker(tracker: TrackedView | null): Record<string, unknown> | null {
    if (!tracker) return null;
    return {
      kind: tracker.kind,
      path: tracker.file.path,
      leaf: this.describeLeaf(tracker.leaf),
    };
  }

  private cancelRetry(): void {
    if (this.retryTimer === null) return;
    clearPluginTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private onRename(file: TAbstractFile, oldPath: string): void {
    this.invalidateDeepLinkReuse();
    if (this.pendingPdfRestore?.path === oldPath) this.cancelPendingPdfRestore();
    this.store.renamePath(oldPath, file.path);
    this.deletedPaths.add(oldPath);
    this.deletedPaths.delete(file.path);
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (
        this.openedPathByLeaf.get(leaf) === oldPath
        || this.getLeafPath(leaf) === file.path
      ) {
        this.openedPathByLeaf.set(leaf, file.path);
      }
    });
    this.flushStore();
  }

  private onDelete(file: TAbstractFile): void {
    this.invalidateDeepLinkReuse();
    if (this.pendingPdfRestore?.path === file.path) this.cancelPendingPdfRestore();
    this.deletedPaths.add(file.path);
    this.store.deletePath(file.path);
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (
        this.openedPathByLeaf.get(leaf) === file.path
        || this.getLeafPath(leaf) === file.path
      ) {
        this.openedPathByLeaf.delete(leaf);
      }
    });
    this.attachGeneration += 1;
    this.cancelRetry();
    const trackerPath = this.tracker
      ? this.getLeafPath(this.tracker.leaf) ?? this.tracker.file.path
      : null;
    if (trackerPath === file.path) this.detachTracker();
    this.flushStore();
  }

  private isLeafInWorkspace(target: WorkspaceLeaf): boolean {
    let found = false;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf === target) found = true;
    });
    return found;
  }

  private registerWorkspaceEvent(ref: EventRef): void {
    this.eventCleanups.push(() => this.app.workspace.offref(ref));
  }

  private registerVaultEvent(ref: EventRef): void {
    this.eventCleanups.push(() => this.app.vault.offref(ref));
  }

  private flushStore(): void {
    void this.store.flush().catch((error: unknown) => {
      console.error("阅读进度保存失败", error);
    });
  }
}

function isPdfNativePageJump(
  current: ReadingPosition,
  target: ReadingPosition,
): boolean {
  if (current.kind !== "pdf" || target.kind !== "pdf") return false;
  if (current.page === undefined || target.page === undefined) return false;
  return current.page > 1 && current.page !== target.page;
}

function isPdfRestoreTarget(
  current: ReadingPosition,
  target: ReadingPosition,
): boolean {
  if (current.kind !== "pdf" || target.kind !== "pdf") return false;
  if (target.page !== undefined) {
    if (current.page !== target.page) return false;
    if (target.pageOffset === undefined || current.pageOffset === undefined) return true;
    return Math.abs(current.pageOffset - target.pageOffset) <= PDF_PAGE_OFFSET_TOLERANCE;
  }
  if (Math.abs(current.progress - target.progress) <= 0.02) return true;
  const scrollTolerance = Math.max(24, target.scrollTop * 0.02);
  return Math.abs(current.scrollTop - target.scrollTop) <= scrollTolerance;
}
