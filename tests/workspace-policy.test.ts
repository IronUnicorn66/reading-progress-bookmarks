import type { App, TFile, WorkspaceLeaf } from "obsidian";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpenAction, ReadingBookmark, ReadingPosition } from "../src/model";
import { ReadingStateStore } from "../src/store";
import type { TrackedView } from "../src/tracker";
import { WorkspaceCoordinator } from "../src/workspace-coordinator";
import {
  detectDeepLink,
  selectReusableLeaf,
} from "../src/workspace-policy";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("workspace policy", () => {
  it("detects markdown and pdf subpaths", () => {
    expect(detectDeepLink({ state: { file: "a.md" }, eState: { subpath: "#Heading" } })).toBe(true);
    expect(detectDeepLink({ state: { file: "a.pdf", subpath: "#page=8" } })).toBe(true);
    expect(detectDeepLink({ state: { file: "a.md" }, eState: {} })).toBe(false);
  });

  it("protects recognizable and uncertain navigation targets", () => {
    expect(detectDeepLink({ state: { file: "a.pdf#page=8" } })).toBe(true);
    expect(detectDeepLink({ state: { file: "a.md#Heading" } })).toBe(true);
    expect(detectDeepLink({ state: { file: "a.md#^block-id" } })).toBe(true);
    expect(detectDeepLink({ state: { heading: "Heading" } })).toBe(true);
    expect(detectDeepLink({ eState: { blockId: "block-id" } })).toBe(true);
    expect(detectDeepLink({ eState: { subpath: { unknown: true } } })).toBe(true);
  });

  it("selects an existing leaf for the same path", () => {
    expect(selectReusableLeaf("new", "a.md", [
      { id: "old", path: "a.md", detached: false },
      { id: "new", path: "a.md", detached: false },
      { id: "other", path: "b.md", detached: false },
    ])).toBe("old");
  });

  it("does not reuse a detached or different leaf", () => {
    expect(selectReusableLeaf("new", "a.md", [
      { id: "old", path: "a.md", detached: true },
      { id: "other", path: "b.md", detached: false },
    ])).toBeNull();
  });
});

describe("WorkspaceCoordinator", () => {
  it("restores ordinary opens but protects deep links before mounting listeners", () => {
    const ordinaryLeaf = createLeaf("a.md");
    const deepLeaf = createLeaf("b.md", "#Heading");
    const ordinary = createTracker(ordinaryLeaf);
    const deep = createTracker(deepLeaf);
    const restorePosition = positionAt(0.4);
    const store = createStore();
    store.consumeOpen
      .mockReturnValueOnce({ type: "restore", position: restorePosition })
      .mockReturnValueOnce({ type: "none" });
    const app = createApp([ordinaryLeaf, deepLeaf]);
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      (leaf) => leaf === ordinaryLeaf ? ordinary.value : deep.value,
    );

    coordinator.scheduleAttach(ordinaryLeaf);
    expect(store.consumeOpen).toHaveBeenNthCalledWith(1, "a.md", false);
    expect(ordinary.restore).toHaveBeenCalledWith(restorePosition);
    expect(ordinary.scroll.addEventListener).toHaveBeenCalledAfter(ordinary.restore);
    store.savePosition.mockClear();
    ordinary.scroll.dispatchEvent(new Event("scroll"));
    expect(store.savePosition).toHaveBeenCalledWith("a.md", ordinary.position);

    store.savePosition.mockClear();
    coordinator.scheduleAttach(deepLeaf);
    expect(store.savePosition).toHaveBeenCalledWith("a.md", ordinary.position);
    expect(store.consumeOpen).toHaveBeenNthCalledWith(2, "b.md", true);
    expect(deep.restore).not.toHaveBeenCalled();
  });

  it("delegates bookmark rendering once per update", () => {
    const leaf = createLeaf("a.md");
    const tracker = createTracker(leaf);
    const app = createApp([leaf]);
    const store = createStore();
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => tracker.value,
      {
        onTrackerUpdate: (current) => {
          current.markBookmark(store.bookmark);
        },
      },
    );

    coordinator.scheduleAttach(leaf);
    tracker.scroll.dispatchEvent(new Event("scroll"));

    expect(tracker.markBookmark).toHaveBeenCalledTimes(2);
  });

  it("transfers a deep-link target to the reused leaf before detaching the duplicate", async () => {
    const events: string[] = [];
    const oldLeaf = createLeaf("a.md", undefined, events, "old");
    const newLeaf = createLeaf("a.md", "#Heading", events, "new");
    let confirmTransfer: (() => void) | undefined;
    vi.mocked(oldLeaf.setViewState).mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        confirmTransfer = resolve;
      }),
    );
    const oldTracker = createTracker(oldLeaf);
    const app = createApp([oldLeaf], events);
    const store = createStore();
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => oldTracker.value,
    );
    coordinator.start();
    coordinator.scheduleAttach(oldLeaf);
    app.addLeaf(newLeaf);

    coordinator.scheduleAttach(newLeaf);
    expect(newLeaf.detach).not.toHaveBeenCalled();
    confirmTransfer?.();
    await settlePromises();

    expect(oldLeaf.setViewState).toHaveBeenCalledWith(
      newLeaf.getViewState(),
      newLeaf.getEphemeralState(),
    );
    expect(store.consumeOpen).toHaveBeenLastCalledWith("a.md", true);
    expect(newLeaf.detach).toHaveBeenCalledAfter(oldLeaf.setViewState as ReturnType<typeof vi.fn>);
  });

  it("keeps and refocuses a deep-link leaf when target transfer fails", async () => {
    const oldLeaf = createLeaf("a.md");
    const newLeaf = createLeaf("a.md", "#Heading");
    vi.mocked(oldLeaf.setViewState).mockRejectedValueOnce(new Error("navigation failed"));
    const oldTracker = createTracker(oldLeaf);
    const newTracker = createTracker(newLeaf);
    const app = createApp([oldLeaf]);
    const store = createStore();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      (leaf) => leaf === oldLeaf ? oldTracker.value : newTracker.value,
    );
    coordinator.start();
    coordinator.scheduleAttach(oldLeaf);
    app.addLeaf(newLeaf);

    coordinator.scheduleAttach(newLeaf);
    await settlePromises();

    expect(newLeaf.detach).not.toHaveBeenCalled();
    expect(app.setActiveLeaf).toHaveBeenLastCalledWith(newLeaf, { focus: true });
    expect(coordinator.getCurrentTracker()?.leaf).toBe(newLeaf);
    expect(store.consumeOpen).toHaveBeenLastCalledWith("a.md", true);
  });

  it("keeps a third leaf active when a stale deep-link transfer resolves", async () => {
    const oldLeaf = createLeaf("a.md");
    const duplicateLeaf = createLeaf("a.md", "#Heading");
    const thirdLeaf = createLeaf("third.md");
    let confirmTransfer: (() => void) | undefined;
    vi.mocked(oldLeaf.setViewState).mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        confirmTransfer = resolve;
      }),
    );
    const oldTracker = createTracker(oldLeaf);
    const duplicateTracker = createTracker(duplicateLeaf);
    const thirdTracker = createTracker(thirdLeaf);
    const app = createApp([oldLeaf]);
    const store = createStore();
    const factory = vi.fn((leaf: WorkspaceLeaf) => {
      if (leaf === oldLeaf) return oldTracker.value;
      if (leaf === duplicateLeaf) return duplicateTracker.value;
      return thirdTracker.value;
    });
    const coordinator = new WorkspaceCoordinator(app.value, store.value, factory);
    coordinator.start();
    coordinator.scheduleAttach(oldLeaf);
    app.addLeaf(duplicateLeaf);
    coordinator.scheduleAttach(duplicateLeaf);
    app.emitWorkspace("file-open", (duplicateLeaf.view as unknown as { file: TFile }).file);
    queueMicrotask(() => app.emitWorkspace("layout-change"));
    await Promise.resolve();
    app.addLeaf(thirdLeaf);
    app.activateLeaf(thirdLeaf);
    const oldAttachCount = factory.mock.calls.filter(([leaf]) => leaf === oldLeaf).length;

    confirmTransfer?.();
    await settlePromises();

    expect(app.getActiveLeaf()).toBe(thirdLeaf);
    expect(coordinator.getCurrentTracker()?.leaf).toBe(thirdLeaf);
    expect(duplicateLeaf.detach).not.toHaveBeenCalled();
    expect(factory.mock.calls.filter(([leaf]) => leaf === oldLeaf)).toHaveLength(oldAttachCount);
  });

  it("keeps a third leaf active when a stale deep-link transfer rejects", async () => {
    const oldLeaf = createLeaf("a.md");
    const duplicateLeaf = createLeaf("a.md", "#Heading");
    const thirdLeaf = createLeaf("third.md");
    let rejectTransfer: ((error: Error) => void) | undefined;
    vi.mocked(oldLeaf.setViewState).mockImplementationOnce(
      () => new Promise<void>((_resolve, reject) => {
        rejectTransfer = reject;
      }),
    );
    const oldTracker = createTracker(oldLeaf);
    const duplicateTracker = createTracker(duplicateLeaf);
    const thirdTracker = createTracker(thirdLeaf);
    const app = createApp([oldLeaf]);
    const store = createStore();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const factory = vi.fn((leaf: WorkspaceLeaf) => {
      if (leaf === oldLeaf) return oldTracker.value;
      if (leaf === duplicateLeaf) return duplicateTracker.value;
      return thirdTracker.value;
    });
    const coordinator = new WorkspaceCoordinator(app.value, store.value, factory);
    coordinator.start();
    coordinator.scheduleAttach(oldLeaf);
    app.addLeaf(duplicateLeaf);
    coordinator.scheduleAttach(duplicateLeaf);
    queueMicrotask(() => {
      app.emitWorkspace(
        "file-open",
        (duplicateLeaf.view as unknown as { file: TFile }).file,
      );
    });
    await Promise.resolve();
    app.addLeaf(thirdLeaf);
    app.activateLeaf(thirdLeaf);
    const oldAttachCount = factory.mock.calls.filter(([leaf]) => leaf === oldLeaf).length;

    rejectTransfer?.(new Error("navigation failed"));
    await settlePromises();

    expect(app.getActiveLeaf()).toBe(thirdLeaf);
    expect(coordinator.getCurrentTracker()?.leaf).toBe(thirdLeaf);
    expect(duplicateLeaf.detach).not.toHaveBeenCalled();
    expect(factory.mock.calls.filter(([leaf]) => leaf === oldLeaf)).toHaveLength(oldAttachCount);
  });

  it("focuses an existing same-path leaf before safely detaching the duplicate", () => {
    const events: string[] = [];
    const oldLeaf = createLeaf("a.md", undefined, events, "old");
    const newLeaf = createLeaf("a.md", undefined, events, "new");
    const oldTracker = createTracker(oldLeaf);
    const app = createApp([oldLeaf], events);
    const store = createStore();
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      (leaf) => leaf === oldLeaf ? oldTracker.value : null,
    );
    coordinator.start();
    coordinator.scheduleAttach(oldLeaf);
    app.addLeaf(newLeaf);

    coordinator.scheduleAttach(newLeaf);

    expect(app.setActiveLeaf).toHaveBeenCalledWith(oldLeaf, { focus: true });
    expect(newLeaf.detach).toHaveBeenCalledTimes(1);
    expect(events.slice(-2)).toEqual(["activate:old", "detach:new"]);
    expect(oldLeaf.detach).not.toHaveBeenCalled();
    expect(store.consumeOpen).toHaveBeenCalledTimes(1);
  });

  it("does not reuse a same-path unsupported custom view", () => {
    const customLeaf = createLeaf("a.md", undefined, [], "custom", "kanban");
    const markdownLeaf = createLeaf("a.md");
    const tracker = createTracker(markdownLeaf);
    const app = createApp([customLeaf]);
    const store = createStore();
    const coordinator = new WorkspaceCoordinator(app.value, store.value, () => tracker.value);
    app.addLeaf(markdownLeaf);

    coordinator.scheduleAttach(markdownLeaf);

    expect(app.setActiveLeaf).not.toHaveBeenCalled();
    expect(markdownLeaf.detach).not.toHaveBeenCalled();
    expect(coordinator.getCurrentTracker()?.leaf).toBe(markdownLeaf);
  });

  it("keeps duplicate bookkeeping reusable when detach throws", () => {
    const oldLeaf = createLeaf("a.md");
    const newLeaf = createLeaf("a.md");
    vi.mocked(newLeaf.detach).mockImplementation(() => {
      throw new Error("detach failed");
    });
    const tracker = createTracker(oldLeaf);
    const app = createApp([oldLeaf]);
    const store = createStore();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const coordinator = new WorkspaceCoordinator(app.value, store.value, () => tracker.value);
    coordinator.scheduleAttach(oldLeaf);
    app.addLeaf(newLeaf);

    expect(() => coordinator.scheduleAttach(newLeaf)).not.toThrow();
    expect(() => coordinator.scheduleAttach(newLeaf)).not.toThrow();

    expect(newLeaf.detach).toHaveBeenCalledTimes(2);
    expect(app.setActiveLeaf).toHaveBeenLastCalledWith(oldLeaf, { focus: true });
    expect(coordinator.getCurrentTracker()?.leaf).toBe(oldLeaf);
  });

  it("stops retrying after 30 waits", async () => {
    vi.useFakeTimers();
    const waitingLeaf = createLeaf("a.pdf");
    const app = createApp([waitingLeaf]);
    const store = createStore();
    const factory = vi.fn(() => null);
    const onTrackerChange = vi.fn();
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      factory,
      { onTrackerChange },
    );

    coordinator.scheduleAttach(waitingLeaf);
    await vi.advanceTimersByTimeAsync(4000);

    expect(factory).toHaveBeenCalledTimes(31);
    expect(onTrackerChange).toHaveBeenLastCalledWith(null);
  });

  it("stops retrying when a leaf is removed from the workspace", async () => {
    vi.useFakeTimers();
    const waitingLeaf = createLeaf("a.pdf");
    const app = createApp([waitingLeaf]);
    const store = createStore();
    const factory = vi.fn(() => null);
    const coordinator = new WorkspaceCoordinator(app.value, store.value, factory);

    coordinator.scheduleAttach(waitingLeaf);
    app.removeLeaf(waitingLeaf);
    await vi.advanceTimersByTimeAsync(1000);

    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("retries an unready tracker at most 30 times and cancels stale retries", async () => {
    vi.useFakeTimers();
    const waitingLeaf = createLeaf("a.pdf");
    const readyLeaf = createLeaf("b.md");
    const readyTracker = createTracker(readyLeaf);
    const app = createApp([waitingLeaf, readyLeaf]);
    const store = createStore();
    const factory = vi.fn((leaf: WorkspaceLeaf) => leaf === readyLeaf ? readyTracker.value : null);
    const coordinator = new WorkspaceCoordinator(app.value, store.value, factory);

    coordinator.scheduleAttach(waitingLeaf);
    coordinator.scheduleAttach(readyLeaf);
    await vi.advanceTimersByTimeAsync(3000);

    expect(factory).toHaveBeenCalledTimes(2);
    expect(store.consumeOpen).toHaveBeenCalledWith("b.md", false);
  });

  it("captures and flushes on switch and blur, and reset keeps the bookmark", async () => {
    const leaf = createLeaf("a.md");
    const tracker = createTracker(leaf);
    const app = createApp([leaf]);
    const store = createStore();
    const windowTarget = new EventTarget();
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => tracker.value,
      { windowTarget },
    );
    coordinator.start();
    coordinator.scheduleAttach(leaf);
    store.savePosition.mockClear();
    store.flush.mockClear();

    tracker.scroll.dispatchEvent(new Event("scroll"));
    windowTarget.dispatchEvent(new Event("blur"));
    coordinator.resetCurrentProgress();
    await Promise.resolve();

    expect(store.savePosition).toHaveBeenCalledWith("a.md", tracker.position);
    expect(store.flush).toHaveBeenCalled();
    expect(tracker.scrollTop).toHaveBeenCalled();
    expect(store.resetPosition).toHaveBeenCalledWith("a.md");
    expect(store.removeBookmark).not.toHaveBeenCalled();
  });

  it("keeps a renamed leaf in the same open session", () => {
    const leaf = createLeaf("a.md");
    const tracker = createTracker(leaf);
    const app = createApp([leaf]);
    const store = createStore();
    const coordinator = new WorkspaceCoordinator(app.value, store.value, () => tracker.value);
    coordinator.start();
    coordinator.scheduleAttach(leaf);
    setLeafPath(leaf, "b.md");

    app.emitVault("rename", { path: "b.md" }, "a.md");
    coordinator.scheduleAttach(leaf);

    expect(store.consumeOpen).toHaveBeenCalledTimes(1);
    expect(store.renamePath).toHaveBeenCalledWith("a.md", "b.md");
  });

  it("does not recreate deleted progress during later schedule or stop", async () => {
    const backend = {
      loadData: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);
    store.savePosition("a.md", positionAt(0.4));
    const leaf = createLeaf("a.md");
    const tracker = createTracker(leaf);
    const app = createApp([leaf]);
    const coordinator = new WorkspaceCoordinator(app.value, store, () => tracker.value);
    coordinator.start();
    coordinator.scheduleAttach(leaf);

    app.emitVault("delete", { path: "a.md" });
    coordinator.scheduleAttach(leaf);
    await coordinator.stop();

    expect(store.getPosition("a.md")).toBeUndefined();
    expect(backend.saveData).toHaveBeenLastCalledWith(expect.objectContaining({ positions: {} }));
  });

  it("routes rename and delete events and releases listeners on stop", async () => {
    const leaf = createLeaf("a.md");
    const tracker = createTracker(leaf);
    const app = createApp([leaf]);
    const store = createStore();
    const coordinator = new WorkspaceCoordinator(app.value, store.value, () => tracker.value);
    coordinator.start();
    coordinator.scheduleAttach(leaf);

    app.emitVault("rename", { path: "b.md" }, "a.md");
    app.emitVault("delete", { path: "b.md" });
    await coordinator.stop();

    expect(store.renamePath).toHaveBeenCalledWith("a.md", "b.md");
    expect(store.deletePath).toHaveBeenCalledWith("b.md");
    expect(tracker.scroll.removeEventListener).toHaveBeenCalled();
    expect(store.flush).toHaveBeenCalled();
    expect(app.offref).toHaveBeenCalledTimes(5);
  });
});

function positionAt(progress: number): ReadingPosition {
  return {
    kind: "markdown",
    progress,
    scrollTop: progress * 1000,
    updatedAt: 10,
    fileMtime: 9,
  };
}

function createLeaf(
  path: string,
  subpath?: string,
  events: string[] = [],
  name = path,
  viewType = path.endsWith(".pdf") ? "pdf" : "markdown",
): WorkspaceLeaf & { detach: ReturnType<typeof vi.fn>; setViewState: ReturnType<typeof vi.fn> } {
  const file = { path, extension: path.endsWith(".pdf") ? "pdf" : "md" } as TFile;
  return {
    view: { file, getViewType: () => viewType },
    getViewState: () => ({ type: viewType, state: { file: file.path } }),
    getEphemeralState: () => subpath ? { subpath } : {},
    setViewState: vi.fn().mockResolvedValue(undefined),
    detach: vi.fn(() => events.push(`detach:${name}`)),
  } as unknown as WorkspaceLeaf & {
    detach: ReturnType<typeof vi.fn>;
    setViewState: ReturnType<typeof vi.fn>;
  };
}

function setLeafPath(leaf: WorkspaceLeaf, path: string): void {
  const file = (leaf.view as unknown as { file: { path: string } }).file;
  file.path = path;
}

async function settlePromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function createTracker(leaf: WorkspaceLeaf) {
  const position = positionAt(0.3);
  const scroll = new EventTarget();
  const addEventListener = vi.spyOn(scroll, "addEventListener");
  const removeEventListener = vi.spyOn(scroll, "removeEventListener");
  const restore = vi.fn();
  const scrollTop = vi.fn();
  const markBookmark = vi.fn();
  const clearMark = vi.fn();
  const value: TrackedView = {
    kind: "markdown",
    leaf,
    file: (leaf.view as unknown as { file: TFile }).file,
    scrollEl: scroll as unknown as HTMLElement,
    read: () => position,
    restore,
    scrollTop,
    markBookmark,
    clearMark,
  };
  return {
    value,
    position,
    scroll: { dispatchEvent: scroll.dispatchEvent.bind(scroll), addEventListener, removeEventListener },
    restore,
    scrollTop,
    markBookmark,
    clearMark,
  };
}

function createStore() {
  const bookmark = { ...positionAt(0.2), createdAt: 11 } satisfies ReadingBookmark;
  const api = {
    getData: vi.fn(() => ({ settings: { reuseOpenTabs: true } })),
    consumeOpen: vi.fn<(path: string, deepLink: boolean) => OpenAction>(() => ({ type: "none" })),
    savePosition: vi.fn(),
    getBookmark: vi.fn(() => bookmark),
    resetPosition: vi.fn(),
    removeBookmark: vi.fn(),
    renamePath: vi.fn(),
    deletePath: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
  };
  return { ...api, bookmark, value: api as unknown as ReadingStateStore };
}

type EventHandler = (...args: unknown[]) => void;

function createApp(leaves: WorkspaceLeaf[], events: string[] = []) {
  const workspaceHandlers = new Map<string, Set<EventHandler>>();
  const vaultHandlers = new Map<string, Set<EventHandler>>();
  let activeLeaf = leaves.at(-1) ?? null;
  const offref = vi.fn((ref: { emitter: Map<string, Set<EventHandler>>; name: string; handler: EventHandler }) => {
    ref.emitter.get(ref.name)?.delete(ref.handler);
  });
  const addHandler = (
    emitter: Map<string, Set<EventHandler>>,
    name: string,
    handler: EventHandler,
  ) => {
    const handlers = emitter.get(name) ?? new Set<EventHandler>();
    handlers.add(handler);
    emitter.set(name, handlers);
    return { emitter, name, handler };
  };
  const setActiveLeaf = vi.fn((leaf: WorkspaceLeaf) => {
    activeLeaf = leaf;
    const index = leaves.indexOf(leaf);
    events.push(`activate:${index === 0 ? "old" : "new"}`);
    for (const handler of workspaceHandlers.get("active-leaf-change") ?? []) handler(leaf);
  });
  const value = {
    workspace: {
      on: (name: string, handler: EventHandler) => addHandler(workspaceHandlers, name, handler),
      offref,
      getMostRecentLeaf: () => activeLeaf,
      iterateRootLeaves: (callback: (leaf: WorkspaceLeaf) => void) => leaves.forEach(callback),
      iterateAllLeaves: (callback: (leaf: WorkspaceLeaf) => void) => leaves.forEach(callback),
      setActiveLeaf,
    },
    vault: {
      on: (name: string, handler: EventHandler) => addHandler(vaultHandlers, name, handler),
      offref,
    },
  } as unknown as App;
  return {
    value,
    setActiveLeaf,
    offref,
    addLeaf(leaf: WorkspaceLeaf) {
      leaves.push(leaf);
      activeLeaf = leaf;
    },
    removeLeaf(leaf: WorkspaceLeaf) {
      const index = leaves.indexOf(leaf);
      if (index >= 0) leaves.splice(index, 1);
      if (activeLeaf === leaf) activeLeaf = leaves.at(-1) ?? null;
    },
    activateLeaf(leaf: WorkspaceLeaf) {
      setActiveLeaf(leaf);
    },
    getActiveLeaf() {
      return activeLeaf;
    },
    emitWorkspace(name: string, ...args: unknown[]) {
      for (const handler of workspaceHandlers.get(name) ?? []) handler(...args);
    },
    emitVault(name: string, ...args: unknown[]) {
      for (const handler of vaultHandlers.get(name) ?? []) handler(...args);
    },
  };
}
