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

export interface WorkspaceCoordinatorOptions {
  windowTarget?: EventTarget | null;
  onTrackerChange?: (tracker: TrackedView | null) => void;
  onTrackerUpdate?: (tracker: TrackedView) => void;
}

export class WorkspaceCoordinator {
  private tracker: TrackedView | null = null;
  private attachGeneration = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private isReusingLeaf = false;
  private started = false;
  private stopped = false;
  private readonly eventCleanups: Array<() => void> = [];
  private readonly detachedLeaves = new WeakSet<WorkspaceLeaf>();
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
        if (!this.isReusingLeaf) this.scheduleAttach(leaf);
      }),
    );
    this.registerWorkspaceEvent(
      this.app.workspace.on("file-open", (file) => this.scheduleAttachForFile(file)),
    );
    this.registerWorkspaceEvent(
      this.app.workspace.on("layout-change", () => this.scheduleAttach()),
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
    this.captureCurrent(true);
    this.cancelRetry();
    const generation = ++this.attachGeneration;
    const targetLeaf = leaf ?? this.app.workspace.getMostRecentLeaf();
    if (!targetLeaf || this.detachedLeaves.has(targetLeaf)) {
      this.detachTracker();
      return;
    }

    const path = this.getLeafPath(targetLeaf);
    if (path && this.store.getData().settings.reuseOpenTabs) {
      const reusableLeaf = this.findReusableLeaf(targetLeaf, path);
      if (reusableLeaf) {
        this.reuseLeaf(targetLeaf, reusableLeaf, path, generation);
        return;
      }
    }

    this.detachTracker();
    this.tryAttach(targetLeaf, generation, 0, true);
  }

  captureCurrent(immediate: boolean): void {
    const tracker = this.tracker;
    if (!tracker) return;
    this.store.savePosition(tracker.file.path, tracker.read());
    if (immediate) this.flushStore();
  }

  resetCurrentProgress(): void {
    const tracker = this.tracker;
    if (!tracker) return;
    tracker.scrollTop();
    this.store.resetPosition(tracker.file.path);
    tracker.markBookmark(this.store.getBookmark(tracker.file.path));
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
    if (this.stopped || generation !== this.attachGeneration || this.detachedLeaves.has(leaf)) {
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
    const isNewOpen = consumeOpen && this.openedPathByLeaf.get(leaf) !== path;
    if (isNewOpen) {
      const decision = this.getRestoreDecision(leaf, path);
      this.applyRestoreDecision(tracker, decision);
      this.openedPathByLeaf.set(leaf, path);
    } else if (!consumeOpen) {
      this.openedPathByLeaf.set(leaf, path);
    }

    this.tracker = tracker;
    tracker.scrollEl.addEventListener("scroll", this.onScrollBound, { passive: true });
    tracker.markBookmark(this.store.getBookmark(path));
    this.options.onTrackerChange?.(tracker);
    this.options.onTrackerUpdate?.(tracker);
  }

  private getRestoreDecision(leaf: WorkspaceLeaf, path: string): RestoreDecision {
    const context: OpenContext = {
      state: leaf.getViewState().state,
      eState: leaf.getEphemeralState() as Record<string, unknown>,
    };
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
  ): void {
    this.isReusingLeaf = true;
    try {
      this.app.workspace.setActiveLeaf(reusableLeaf, { focus: true });
      if (
        duplicateLeaf !== reusableLeaf
        && !this.detachedLeaves.has(duplicateLeaf)
        && this.getLeafPath(duplicateLeaf) === path
      ) {
        this.detachedLeaves.add(duplicateLeaf);
        duplicateLeaf.detach();
      }
    } finally {
      this.isReusingLeaf = false;
    }

    if (this.tracker?.leaf === reusableLeaf && this.tracker.file.path === path) {
      this.options.onTrackerChange?.(this.tracker);
      this.options.onTrackerUpdate?.(this.tracker);
      return;
    }

    this.detachTracker();
    this.tryAttach(reusableLeaf, generation, 0, false);
  }

  private findReusableLeaf(currentLeaf: WorkspaceLeaf, path: string): WorkspaceLeaf | null {
    const candidates = new Map<string, WorkspaceLeaf>();
    const policyCandidates: LeafCandidate[] = [];
    this.app.workspace.iterateRootLeaves((leaf) => {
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
    this.captureCurrent(false);
    tracker.markBookmark(this.store.getBookmark(tracker.file.path));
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
    this.store.renamePath(oldPath, file.path);
    this.flushStore();
  }

  private onDelete(file: TAbstractFile): void {
    this.store.deletePath(file.path);
    this.flushStore();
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
