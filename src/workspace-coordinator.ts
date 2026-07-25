import type {
  App,
  EventRef,
  TAbstractFile,
  TFile,
  WorkspaceLeaf,
} from "obsidian";

import type { ReadingStateStore } from "./store";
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

type TrackerFactory = (leaf: WorkspaceLeaf) => TrackedView | null;

interface PendingDeepLinkReuse {
  token: number;
  reusableLeaf: WorkspaceLeaf;
  path: string;
}

export interface WorkspaceCoordinatorOptions {
  windowTarget?: EventTarget | null;
  onTrackerChange?: (tracker: TrackedView | null) => void;
  onTrackerUpdate?: (tracker: TrackedView) => void;
}

export class WorkspaceCoordinator {
  private tracker: TrackedView | null = null;
  private attachGeneration = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private isHandlingSynchronousReuse = false;
  private reuseOperationToken = 0;
  private pendingDeepLinkReuse: PendingDeepLinkReuse | null = null;
  private started = false;
  private stopped = false;
  private readonly eventCleanups: Array<() => void> = [];
  private readonly detachedLeaves = new WeakSet<WorkspaceLeaf>();
  private readonly deletedPaths = new Set<string>();
  private readonly openedPathByLeaf = new WeakMap<WorkspaceLeaf, string>();
  private readonly leafIds = new WeakMap<WorkspaceLeaf, string>();
  private nextLeafId = 1;
  private readonly windowTarget: EventTarget | null;
  private readonly onScrollBound = (): void => this.onScroll();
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
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.stopped = false;

    this.registerWorkspaceEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (this.isHandlingSynchronousReuse) return;
        if (leaf && leaf === this.pendingDeepLinkReuse?.reusableLeaf) return;
        this.scheduleAttach(leaf);
      }),
    );
    this.registerWorkspaceEvent(
      this.app.workspace.on("file-open", (file) => this.scheduleAttachForFile(file)),
    );
    this.registerWorkspaceEvent(
      this.app.workspace.on("layout-change", () => {
        if (this.isHandlingSynchronousReuse || this.isExpectedReuseWorkspaceEvent()) return;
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
    this.captureCurrent(true);
    this.cancelRetry();
    const generation = ++this.attachGeneration;
    const targetLeaf = leaf ?? this.app.workspace.getMostRecentLeaf();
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

  captureCurrent(immediate: boolean): void {
    const tracker = this.tracker;
    if (!tracker) return;
    const path = this.getLeafPath(tracker.leaf) ?? tracker.file.path;
    if (this.deletedPaths.has(path) || this.deletedPaths.has(tracker.file.path)) return;
    this.store.savePosition(path, tracker.read());
    if (immediate) this.flushStore();
  }

  resetCurrentProgress(): void {
    const tracker = this.tracker;
    if (!tracker) return;
    const path = this.getLeafPath(tracker.leaf) ?? tracker.file.path;
    if (this.deletedPaths.has(path)) return;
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
    this.captureCurrent(false);
    this.stopped = true;
    this.started = false;
    this.invalidateDeepLinkReuse();
    this.attachGeneration += 1;
    this.cancelRetry();
    this.detachTracker();
    for (const cleanup of this.eventCleanups.splice(0)) cleanup();
    this.windowTarget?.removeEventListener("blur", this.onBlurBound);
    this.windowTarget?.removeEventListener("beforeunload", this.onBeforeUnloadBound);
    await this.store.flush();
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
      if (attempt < ATTACH_RETRIES && this.isSupportedLeaf(leaf)) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          this.tryAttach(leaf, generation, attempt + 1, consumeOpen);
        }, ATTACH_RETRY_DELAY_MS);
      } else {
        this.options.onTrackerChange?.(null);
      }
      return;
    }

    const path = tracker.file.path;
    if (this.deletedPaths.has(path)) return;
    const isNewOpen = consumeOpen && this.openedPathByLeaf.get(leaf) !== path;
    if (isNewOpen) {
      const decision = this.getRestoreDecision(path, this.getOpenContext(leaf));
      this.applyRestoreDecision(tracker, decision);
      this.openedPathByLeaf.set(leaf, path);
    } else if (!consumeOpen) {
      this.openedPathByLeaf.set(leaf, path);
    }

    this.tracker = tracker;
    tracker.scrollEl.addEventListener("scroll", this.onScrollBound, { passive: true });
    this.options.onTrackerChange?.(tracker);
    this.options.onTrackerUpdate?.(tracker);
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
    const tracker = this.tracker;
    if (!tracker) return;
    const path = this.getLeafPath(tracker.leaf) ?? tracker.file.path;
    if (this.deletedPaths.has(path)) return;
    this.captureCurrent(false);
    this.options.onTrackerUpdate?.(tracker);
  }

  private isSupportedLeaf(leaf: WorkspaceLeaf): boolean {
    const type = leaf.view.getViewType();
    if (type === "markdown") return true;
    const path = this.getLeafPath(leaf);
    return type === "pdf" && path?.toLowerCase().endsWith(".pdf") === true;
  }

  private detachTracker(): void {
    const tracker = this.tracker;
    if (!tracker) return;
    tracker.scrollEl.removeEventListener("scroll", this.onScrollBound);
    tracker.clearMark();
    this.tracker = null;
    this.options.onTrackerChange?.(null);
  }

  private cancelRetry(): void {
    if (this.retryTimer === null) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private onRename(file: TAbstractFile, oldPath: string): void {
    this.invalidateDeepLinkReuse();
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
