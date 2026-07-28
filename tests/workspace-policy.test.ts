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
  it("keeps tracking the most recent document when a sidebar leaf becomes active", () => {
    const markdownLeaf = createLeaf("a.md");
    const sidebarLeaf = createLeaf("sidebar", undefined, [], "sidebar", "claudian");
    const tracker = createTracker(markdownLeaf);
    const app = createApp([markdownLeaf]);
    const store = createStore();
    const onTrackerChange = vi.fn();
    const onDebug = vi.fn();
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      (leaf) => leaf === markdownLeaf ? tracker.value : null,
      { onTrackerChange, onDebug },
    );
    coordinator.start();
    coordinator.scheduleAttach(markdownLeaf);
    app.addSideLeaf(sidebarLeaf);

    app.activateLeaf(sidebarLeaf);

    expect(coordinator.getCurrentTracker()).toBe(tracker.value);
    expect(onTrackerChange).toHaveBeenLastCalledWith(tracker.value);
    expect(onDebug).toHaveBeenCalledWith(
      "workspace.active-leaf-change",
      expect.objectContaining({
        leaf: expect.objectContaining({ type: "claudian", path: "sidebar" }),
      }),
    );
    expect(onDebug).toHaveBeenCalledWith(
      "tracker.mounted",
      expect.objectContaining({ path: "a.md", kind: "markdown" }),
    );
  });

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

  it("waits for the editor to show the target file before consuming its restore", async () => {
    vi.useFakeTimers();
    const leaf = createLeaf("target.md");
    const tracker = createTracker(leaf);
    let visibleContent = "content from the previous file";
    tracker.value.contentSnapshot = () => visibleContent;
    const restorePosition = positionAt(0.4);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: restorePosition });
    const app = createApp([leaf]);
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => tracker.value,
      { readFile: async () => "target content" },
    );

    coordinator.scheduleAttach(leaf);
    await settlePromises();

    expect(store.consumeOpen).not.toHaveBeenCalled();
    expect(tracker.restore).not.toHaveBeenCalled();
    expect(coordinator.getCurrentTracker()).toBeNull();

    visibleContent = "target content";
    await vi.advanceTimersByTimeAsync(100);
    await settlePromises();

    expect(store.consumeOpen).toHaveBeenCalledOnce();
    expect(store.consumeOpen).toHaveBeenCalledWith("target.md", false);
    expect(tracker.restore).toHaveBeenCalledWith(restorePosition);
    expect(coordinator.getCurrentTracker()).toBe(tracker.value);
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

  it("coalesces scroll events into one animation frame and shares the measured position", () => {
    const leaf = createLeaf("a.md");
    const tracker = createTracker(leaf);
    const app = createApp([leaf]);
    const store = createStore();
    const onTrackerUpdate = vi.fn();
    let scheduled: (() => void) | undefined;
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => tracker.value,
      {
        onTrackerUpdate,
        requestAnimationFrame: (callback) => {
          scheduled = callback;
          return 1;
        },
        cancelAnimationFrame: vi.fn(),
      },
    );
    coordinator.scheduleAttach(leaf);
    tracker.read.mockClear();
    store.savePosition.mockClear();
    onTrackerUpdate.mockClear();

    tracker.scroll.dispatchEvent(new Event("scroll"));
    tracker.scroll.dispatchEvent(new Event("scroll"));
    tracker.scroll.dispatchEvent(new Event("scroll"));

    expect(tracker.read).not.toHaveBeenCalled();
    expect(store.savePosition).not.toHaveBeenCalled();
    scheduled?.();
    expect(tracker.read).toHaveBeenCalledOnce();
    expect(store.savePosition).toHaveBeenCalledOnce();
    expect(onTrackerUpdate).toHaveBeenCalledWith(tracker.value, tracker.position);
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

  it("replays a pending PDF restore after same-leaf reattach without saving initialization zero", async () => {
    vi.useFakeTimers();
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const initializationZero = pdfPositionAt(1, 0, 0, 0);
    const first = createMutablePdfTracker(leaf, target);
    const second = createMutablePdfTracker(leaf, initializationZero);
    let current = first;
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => current.value,
    );

    coordinator.scheduleAttach(leaf);
    expect(first.restore).toHaveBeenCalledWith(target);
    store.savePosition.mockClear();

    first.setPosition(initializationZero);
    first.scroll.dispatchEvent(new Event("scroll"));
    await vi.advanceTimersByTimeAsync(3500);
    current = second;
    coordinator.scheduleAttach(leaf);
    second.scroll.dispatchEvent(new Event("scroll"));

    expect(second.restore).toHaveBeenCalledWith(target);
    expect(store.savePosition).not.toHaveBeenCalledWith(
      "a.pdf",
      expect.objectContaining({ page: 1, scrollTop: 0 }),
    );
  });

  it("cancels a pending PDF restore on file switch without saving the transient top", async () => {
    vi.useFakeTimers();
    const pdfLeaf = createLeaf("a.pdf");
    const markdownLeaf = createLeaf("b.md");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const initializationZero = pdfPositionAt(1, 0, 0, 0);
    const pdf = createMutablePdfTracker(pdfLeaf, target);
    const markdown = createTracker(markdownLeaf);
    const app = createApp([pdfLeaf]);
    const store = createStore();
    store.consumeOpen
      .mockReturnValueOnce({ type: "restore", position: target })
      .mockReturnValueOnce({ type: "none" });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      (leaf) => leaf === pdfLeaf ? pdf.value : markdown.value,
    );

    coordinator.scheduleAttach(pdfLeaf);
    store.savePosition.mockClear();
    store.flush.mockClear();
    pdf.setPosition(initializationZero);
    app.addLeaf(markdownLeaf);
    coordinator.scheduleAttach(markdownLeaf);
    await vi.runAllTimersAsync();

    expect(store.savePosition).not.toHaveBeenCalledWith(
      "a.pdf",
      expect.objectContaining({ page: 1, scrollTop: 0 }),
    );
    expect(store.flush).toHaveBeenCalled();
    expect(pdf.restore).toHaveBeenCalledTimes(1);
    expect(coordinator.getCurrentTracker()?.leaf).toBe(markdownLeaf);
  });

  it("flushes without writing an old PDF position into a new file on the same leaf", () => {
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const oldTracker = createMutablePdfTracker(leaf, target);
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    let current: TrackedView = oldTracker.value;
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => current,
    );

    coordinator.scheduleAttach(leaf);
    store.savePosition.mockClear();
    store.flush.mockClear();
    const nextFile = { path: "b.pdf", extension: "pdf" } as TFile;
    (leaf.view as unknown as { file: TFile }).file = nextFile;
    oldTracker.scroll.dispatchEvent(new Event("scroll"));
    current = createMutablePdfTracker(leaf, pdfPositionAt(1, 0, 0, 0)).value;
    coordinator.scheduleAttach(leaf);

    expect(store.savePosition).not.toHaveBeenCalled();
    expect(store.flush).toHaveBeenCalled();
    expect(coordinator.getCurrentTracker()?.file.path).toBe("b.pdf");
  });

  it("lets a same-leaf PDF deep link cancel pending restore before capture", () => {
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const initializationZero = pdfPositionAt(1, 0, 0, 0);
    const tracker = createMutablePdfTracker(leaf, target);
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => tracker.value,
    );

    coordinator.scheduleAttach(leaf);
    store.savePosition.mockClear();
    tracker.setPosition(initializationZero);
    leaf.setSubpath("#page=8");
    coordinator.scheduleAttach(leaf);

    expect(store.savePosition).not.toHaveBeenCalledWith(
      "a.pdf",
      expect.objectContaining({ page: 1, scrollTop: 0 }),
    );
    expect(tracker.restore).toHaveBeenCalledTimes(1);
  });

  it("lets user wheel scrolling replace a pending PDF restore", () => {
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const userPosition = pdfPositionAt(27, 0.42, 10800, 0.81);
    const tracker = createMutablePdfTracker(leaf, target);
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => tracker.value,
    );

    coordinator.scheduleAttach(leaf);
    store.savePosition.mockClear();
    leafRoot(leaf).dispatchEvent(new Event("wheel"));
    tracker.setPosition(userPosition);
    tracker.scroll.dispatchEvent(new Event("scroll"));

    expect(store.savePosition).toHaveBeenCalledWith("a.pdf", userPosition);
  });

  it("finishes a PDF restore after the target stays stable for five seconds", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const laterPosition = pdfPositionAt(25, 0.25, 9900, 0.75);
    const tracker = createMutablePdfTracker(leaf, target);
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => tracker.value,
    );

    coordinator.scheduleAttach(leaf);
    await vi.advanceTimersByTimeAsync(5000);
    store.savePosition.mockClear();
    tracker.setPosition(laterPosition);
    tracker.scroll.dispatchEvent(new Event("scroll"));

    expect(store.savePosition).toHaveBeenCalledWith("a.pdf", laterPosition);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rechecks the leaf tracker at the stable boundary after a silent PDF replacement", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const initializationZero = pdfPositionAt(1, 0, 0, 0);
    const first = createMutablePdfTracker(leaf, target);
    const second = createMutablePdfTracker(leaf, initializationZero);
    let current = first;
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => current.value,
    );

    coordinator.scheduleAttach(leaf);
    await vi.advanceTimersByTimeAsync(3350);
    current = second;
    await vi.advanceTimersByTimeAsync(1650);

    expect(second.restore).toHaveBeenCalledWith(target);
    expect(second.scroll.addEventListener).toHaveBeenCalledAfter(second.restore);
    expect(coordinator.getCurrentTracker()?.scrollEl).toBe(second.value.scrollEl);
  });

  it("hands a silently replaced PDF tracker to user wheel input before stability check", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const userPosition = pdfPositionAt(27, 0.42, 10800, 0.81);
    const first = createMutablePdfTracker(leaf, target);
    const second = createMutablePdfTracker(leaf, userPosition);
    let current = first;
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => current.value,
    );

    coordinator.scheduleAttach(leaf);
    store.savePosition.mockClear();
    await vi.advanceTimersByTimeAsync(3350);
    current = second;
    leafRoot(leaf).dispatchEvent(new Event("wheel"));
    second.scroll.dispatchEvent(new Event("scroll"));
    await vi.advanceTimersByTimeAsync(2000);

    expect(coordinator.getCurrentTracker()?.scrollEl).toBe(second.value.scrollEl);
    expect(store.savePosition).toHaveBeenCalledWith("a.pdf", userPosition);
    expect(second.restore).not.toHaveBeenCalled();
  });

  it("lets a PDF deep link cancel pending restore from the scroll path", () => {
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const deepLinkPosition = pdfPositionAt(8, 0, 2800, 0.22);
    const tracker = createMutablePdfTracker(leaf, target);
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => tracker.value,
    );

    coordinator.scheduleAttach(leaf);
    store.savePosition.mockClear();
    leaf.setSubpath("#page=8");
    tracker.setPosition(deepLinkPosition);
    tracker.scroll.dispatchEvent(new Event("scroll"));

    expect(tracker.restore).toHaveBeenCalledTimes(1);
    expect(store.savePosition).toHaveBeenCalledWith("a.pdf", deepLinkPosition);
  });

  it("lets a native PDF page jump win when Obsidian clears the deep-link context", () => {
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const nativePageJump = pdfPositionAt(5, 0, 1600, 0.13);
    const tracker = createMutablePdfTracker(leaf, target);
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => tracker.value,
    );

    coordinator.scheduleAttach(leaf);
    store.savePosition.mockClear();
    tracker.setPosition(nativePageJump);
    tracker.scroll.dispatchEvent(new Event("scroll"));

    expect(tracker.restore).toHaveBeenCalledTimes(1);
    expect(store.savePosition).toHaveBeenCalledWith("a.pdf", nativePageJump);
  });

  it("preserves a native PDF page jump already applied before the tracker attaches", () => {
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const nativePageJump = pdfPositionAt(5, 0, 1600, 0.13);
    const tracker = createMutablePdfTracker(leaf, nativePageJump);
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => tracker.value,
    );

    coordinator.scheduleAttach(leaf);

    expect(tracker.restore).not.toHaveBeenCalled();
  });

  it("preserves a native PDF page jump on a silently replaced tracker", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const nativePageJump = pdfPositionAt(5, 0, 1600, 0.13);
    const first = createMutablePdfTracker(leaf, target);
    const second = createMutablePdfTracker(leaf, nativePageJump);
    let current = first;
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => current.value,
    );

    coordinator.scheduleAttach(leaf);
    await vi.advanceTimersByTimeAsync(3350);
    current = second;
    await vi.advanceTimersByTimeAsync(1650);

    expect(second.restore).not.toHaveBeenCalled();
    expect(coordinator.getCurrentTracker()?.scrollEl).toBe(second.value.scrollEl);
  });

  it("expires a pending PDF restore after a generation change leaves no tracker", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const first = createMutablePdfTracker(leaf, target);
    const second = createMutablePdfTracker(leaf, target);
    let current: ReturnType<typeof createMutablePdfTracker> | null = first;
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => current?.value ?? null,
    );

    coordinator.scheduleAttach(leaf);
    current = null;
    coordinator.scheduleAttach(leaf);
    await vi.advanceTimersByTimeAsync(12000);
    current = second;
    coordinator.scheduleAttach(leaf);

    expect(second.restore).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("adopts a silently replaced PDF tracker when the hard deadline releases control", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const initializationZero = pdfPositionAt(1, 0, 0, 0);
    const userPosition = pdfPositionAt(27, 0.42, 10800, 0.81);
    const first = createMutablePdfTracker(leaf, target);
    const second = createMutablePdfTracker(leaf, userPosition);
    let current = first;
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => current.value,
    );

    coordinator.scheduleAttach(leaf);
    await vi.advanceTimersByTimeAsync(4500);
    first.setPosition(initializationZero);
    first.scroll.dispatchEvent(new Event("scroll"));
    await vi.advanceTimersByTimeAsync(4500);
    first.scroll.dispatchEvent(new Event("scroll"));
    await vi.advanceTimersByTimeAsync(2000);
    current = second;
    await vi.advanceTimersByTimeAsync(1000);
    store.savePosition.mockClear();
    second.scroll.dispatchEvent(new Event("scroll"));

    expect(coordinator.getCurrentTracker()?.scrollEl).toBe(second.value.scrollEl);
    expect(second.restore).not.toHaveBeenCalled();
    expect(store.savePosition).toHaveBeenCalledWith("a.pdf", userPosition);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("adopts a replacement tracker before a PDF deep link releases control", () => {
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const deepLinkPosition = pdfPositionAt(8, 0, 2800, 0.22);
    const first = createMutablePdfTracker(leaf, target);
    const second = createMutablePdfTracker(leaf, deepLinkPosition);
    let current = first;
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => current.value,
    );

    coordinator.scheduleAttach(leaf);
    store.savePosition.mockClear();
    current = second;
    leaf.setSubpath("#page=8");
    first.scroll.dispatchEvent(new Event("scroll"));

    expect(coordinator.getCurrentTracker()?.scrollEl).toBe(second.value.scrollEl);
    expect(second.restore).not.toHaveBeenCalled();
    expect(store.savePosition).toHaveBeenCalledWith("a.pdf", deepLinkPosition);
  });

  it("bounds repeated automatic PDF restore attempts and releases at the deadline", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(0));
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const initializationZero = pdfPositionAt(1, 0, 0, 0);
    const laterPosition = pdfPositionAt(26, 0.3, 10300, 0.78);
    const tracker = createMutablePdfTracker(leaf, target);
    const app = createApp([leaf]);
    const store = createStore();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      () => tracker.value,
    );

    coordinator.scheduleAttach(leaf);
    store.savePosition.mockClear();
    for (let index = 0; index < 12; index += 1) {
      tracker.setPosition(initializationZero);
      tracker.scroll.dispatchEvent(new Event("scroll"));
      await vi.advanceTimersByTimeAsync(10);
    }

    expect(tracker.restore).toHaveBeenCalledTimes(8);
    expect(store.savePosition).not.toHaveBeenCalledWith(
      "a.pdf",
      expect.objectContaining({ page: 1, scrollTop: 0 }),
    );

    await vi.advanceTimersByTimeAsync(12000);
    expect(vi.getTimerCount()).toBe(0);
    tracker.setPosition(laterPosition);
    tracker.scroll.dispatchEvent(new Event("scroll"));
    expect(store.savePosition).toHaveBeenCalledWith("a.pdf", laterPosition);
  });

  it("flushes without capturing a transient PDF top while restore is pending", async () => {
    const leaf = createLeaf("a.pdf");
    const target = pdfPositionAt(24, 0.18, 9375, 0.708);
    const initializationZero = pdfPositionAt(1, 0, 0, 0);
    const tracker = createMutablePdfTracker(leaf, target);
    const app = createApp([leaf]);
    const store = createStore();
    const windowTarget = new EventTarget();
    store.consumeOpen.mockReturnValueOnce({ type: "restore", position: target });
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
    tracker.setPosition(initializationZero);

    windowTarget.dispatchEvent(new Event("blur"));
    await Promise.resolve();

    expect(store.savePosition).not.toHaveBeenCalled();
    expect(store.flush).toHaveBeenCalledTimes(1);
  });

  it("flushes the last PDF position without rereading a destroyed tracker when its leaf closes", () => {
    const markdownLeaf = createLeaf("note.md");
    const pdfLeaf = createLeaf("a.pdf");
    const savedPosition = pdfPositionAt(6, 0, 4045, 0.15);
    const destroyedPosition = {
      kind: "pdf",
      progress: 1,
      scrollTop: 0,
      updatedAt: 20,
      fileMtime: 9,
    } satisfies ReadingPosition;
    const pdfTracker = createMutablePdfTracker(pdfLeaf, savedPosition);
    const markdownTracker = createTracker(markdownLeaf);
    const app = createApp([markdownLeaf, pdfLeaf]);
    const store = createStore();
    const coordinator = new WorkspaceCoordinator(
      app.value,
      store.value,
      (leaf) => leaf === pdfLeaf ? pdfTracker.value : markdownTracker.value,
    );
    coordinator.start();
    coordinator.scheduleAttach(pdfLeaf);
    pdfTracker.scroll.dispatchEvent(new Event("scroll"));
    expect(store.savePosition).toHaveBeenLastCalledWith("a.pdf", savedPosition);
    store.savePosition.mockClear();
    store.flush.mockClear();

    pdfTracker.setPosition(destroyedPosition);
    app.removeLeaf(pdfLeaf);
    app.emitWorkspace("active-leaf-change", markdownLeaf);

    expect(store.savePosition).not.toHaveBeenCalledWith("a.pdf", destroyedPosition);
    expect(store.flush).toHaveBeenCalledTimes(1);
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

function pdfPositionAt(
  page: number,
  pageOffset: number,
  scrollTop: number,
  progress: number,
): ReadingPosition {
  return {
    kind: "pdf",
    progress,
    scrollTop,
    page,
    totalPages: 34,
    pageOffset,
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
): WorkspaceLeaf & {
  detach: ReturnType<typeof vi.fn>;
  setViewState: ReturnType<typeof vi.fn>;
  setSubpath(next: string | undefined): void;
} {
  const file = { path, extension: path.endsWith(".pdf") ? "pdf" : "md" } as TFile;
  let currentSubpath = subpath;
  const containerEl = new EventTarget();
  return {
    view: { file, containerEl, getViewType: () => viewType },
    getViewState: () => ({ type: viewType, state: { file: file.path } }),
    getEphemeralState: () => currentSubpath ? { subpath: currentSubpath } : {},
    setViewState: vi.fn().mockResolvedValue(undefined),
    detach: vi.fn(() => events.push(`detach:${name}`)),
    setSubpath(next: string | undefined) {
      currentSubpath = next;
    },
  } as unknown as WorkspaceLeaf & {
    detach: ReturnType<typeof vi.fn>;
    setViewState: ReturnType<typeof vi.fn>;
    setSubpath(next: string | undefined): void;
  };
}

function leafRoot(leaf: WorkspaceLeaf): EventTarget {
  return (leaf.view as unknown as { containerEl: EventTarget }).containerEl;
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
    read: vi.fn(() => position),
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
    read: vi.mocked(value.read),
  };
}

function createMutablePdfTracker(leaf: WorkspaceLeaf, initialPosition: ReadingPosition) {
  let position = initialPosition;
  const scroll = new EventTarget();
  const addEventListener = vi.spyOn(scroll, "addEventListener");
  const removeEventListener = vi.spyOn(scroll, "removeEventListener");
  const restore = vi.fn();
  const value: TrackedView = {
    kind: "pdf",
    leaf,
    file: (leaf.view as unknown as { file: TFile }).file,
    scrollEl: scroll as unknown as HTMLElement,
    read: () => position,
    restore,
    scrollTop: vi.fn(),
    markBookmark: vi.fn(),
    clearMark: vi.fn(),
  };
  return {
    value,
    scroll: {
      dispatchEvent: scroll.dispatchEvent.bind(scroll),
      addEventListener,
      removeEventListener,
    },
    restore,
    setPosition(next: ReadingPosition) {
      position = next;
    },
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
  const sideLeaves: WorkspaceLeaf[] = [];
  const workspaceHandlers = new Map<string, Set<EventHandler>>();
  const vaultHandlers = new Map<string, Set<EventHandler>>();
  let mostRecentRootLeaf = leaves.at(-1) ?? null;
  let activeLeaf = mostRecentRootLeaf;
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
    if (leaves.includes(leaf)) mostRecentRootLeaf = leaf;
    const index = leaves.indexOf(leaf);
    events.push(`activate:${index === 0 ? "old" : "new"}`);
    for (const handler of workspaceHandlers.get("active-leaf-change") ?? []) handler(leaf);
  });
  const value = {
    workspace: {
      on: (name: string, handler: EventHandler) => addHandler(workspaceHandlers, name, handler),
      offref,
      getMostRecentLeaf: () => mostRecentRootLeaf,
      iterateRootLeaves: (callback: (leaf: WorkspaceLeaf) => void) => leaves.forEach(callback),
      iterateAllLeaves: (callback: (leaf: WorkspaceLeaf) => void) => {
        leaves.forEach(callback);
        sideLeaves.forEach(callback);
      },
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
      mostRecentRootLeaf = leaf;
    },
    addSideLeaf(leaf: WorkspaceLeaf) {
      sideLeaves.push(leaf);
    },
    removeLeaf(leaf: WorkspaceLeaf) {
      const index = leaves.indexOf(leaf);
      if (index >= 0) leaves.splice(index, 1);
      if (mostRecentRootLeaf === leaf) mostRecentRootLeaf = leaves.at(-1) ?? null;
      if (activeLeaf === leaf) activeLeaf = mostRecentRootLeaf;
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
