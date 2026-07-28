import { afterEach, describe, expect, it, vi } from "vitest";

import { ReadingStateStore, type DataBackend } from "../src/store";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function positionAt(progress: number) {
  return {
    kind: "markdown" as const,
    progress,
    scrollTop: progress * 1000,
    line: Math.round(progress * 100),
    totalLines: 100,
    updatedAt: 10,
    fileMtime: 9,
  };
}

function createDelayedBackend() {
  const pending: Array<{ data: ReturnType<typeof positionAt>; resolve(): void }> = [];
  let persisted: ReturnType<typeof positionAt> | null = null;
  const backend: DataBackend = {
    loadData: vi.fn().mockResolvedValue(null),
    saveData: vi.fn((data) => new Promise<void>((resolve) => {
      const position = structuredClone(data.positions["a.md"]);
      if (!position) throw new Error("expected a saved position");
      pending.push({
        data: position,
        resolve: () => {
          persisted = position;
          resolve();
        },
      });
    })),
  };
  return { backend, pending, getPersisted: () => persisted };
}

async function settlePromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("ReadingStateStore", () => {
  it("coalesces scroll updates into one save", async () => {
    vi.useFakeTimers();
    const backend = {
      loadData: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);

    store.savePosition("a.md", positionAt(0.1));
    store.savePosition("a.md", positionAt(0.2));
    expect(backend.saveData).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1500);
    expect(backend.saveData).toHaveBeenCalledTimes(1);
    expect(store.getPosition("a.md")?.progress).toBe(0.2);
  });

  it("flushes immediately on demand", async () => {
    const backend = {
      loadData: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);
    store.savePosition("a.md", positionAt(0.4));
    await store.flush();
    expect(backend.saveData).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite a higher schema version", async () => {
    const backend = {
      loadData: vi.fn().mockResolvedValue({ version: 99, positions: {}, bookmarks: {} }),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);
    store.savePosition("a.md", positionAt(0.4));
    await store.flush();

    expect(store.getPosition("a.md")?.progress).toBe(0.4);
    expect(backend.saveData).not.toHaveBeenCalled();
  });

  it("does not write settings through a read-only store", async () => {
    const backend = {
      loadData: vi.fn().mockResolvedValue({ version: 99, positions: {}, bookmarks: {} }),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);

    store.updateSettings({ autoResume: false, reuseOpenTabs: false });
    await store.flush();

    expect(backend.saveData).not.toHaveBeenCalled();
  });

  it("updates settings through the store and persists them", async () => {
    const backend = {
      loadData: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);

    store.updateSettings({ autoResume: false, reuseOpenTabs: false });
    await store.flush();

    expect(store.getData().settings).toMatchObject({
      autoResume: false,
      reuseOpenTabs: false,
      completionThreshold: 0.98,
      restartFromTopOnComplete: true,
      debugLogging: false,
    });
    expect(backend.saveData).toHaveBeenCalledWith(expect.objectContaining({
      settings: expect.objectContaining({
        autoResume: false,
        reuseOpenTabs: false,
      }),
    }));
  });

  it("updates and persists local debug mode", async () => {
    const backend = {
      loadData: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);

    store.setDebugLogging(false);
    await store.flush();

    expect(store.getData().settings.debugLogging).toBe(false);
    expect(backend.saveData).toHaveBeenCalledWith(expect.objectContaining({
      settings: expect.objectContaining({ debugLogging: false }),
    }));
  });

  it("can disable restart-from-top after reaching the completion threshold", async () => {
    const backend = {
      loadData: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);

    store.updateSettings({ restartFromTopOnComplete: false });
    store.savePosition("a.md", positionAt(1));

    expect(store.getPosition("a.md")?.restartFromTopOnNextOpen).toBe(false);
  });

  it("updates the reading position when saving a bookmark", async () => {
    vi.spyOn(Date, "now").mockReturnValue(20);
    const backend = {
      loadData: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);

    store.setBookmark("a.md", positionAt(0.6));

    expect(store.getPosition("a.md")?.progress).toBe(0.6);
    expect(store.getBookmark("a.md")).toMatchObject({
      progress: 0.6,
      createdAt: 20,
    });
  });

  it("persists a consumed completion marker", async () => {
    const backend = {
      loadData: vi.fn().mockResolvedValue({
        version: 2,
        settings: { autoResume: true },
        positions: {
          "a.md": { ...positionAt(1), restartFromTopOnNextOpen: true },
        },
        bookmarks: {},
      }),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);

    expect(store.consumeOpen("a.md", false)).toEqual({ type: "top" });
    await store.flush();

    expect(backend.saveData).toHaveBeenCalledWith(expect.objectContaining({
      positions: expect.objectContaining({
        "a.md": expect.objectContaining({ restartFromTopOnNextOpen: false }),
      }),
    }));
  });

  it("renames, resets, and deletes file state", async () => {
    const backend = {
      loadData: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);
    store.setBookmark("old.md", positionAt(0.5));

    store.renamePath("old.md", "new.md");
    store.resetPosition("new.md");
    expect(store.getPosition("new.md")).toBeUndefined();
    expect(store.getBookmark("new.md")).toBeDefined();

    store.deletePath("new.md");
    expect(store.getBookmark("new.md")).toBeUndefined();
  });

  it("keeps dirty state after a failed save so flush can retry", async () => {
    const backend = {
      loadData: vi.fn().mockResolvedValue(null),
      saveData: vi.fn()
        .mockRejectedValueOnce(new Error("save failed"))
        .mockResolvedValueOnce(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);
    store.savePosition("a.md", positionAt(0.4));

    await expect(store.flush()).rejects.toThrow("save failed");
    await store.flush();

    expect(backend.saveData).toHaveBeenCalledTimes(2);
  });

  it("flushes pending state when destroyed", async () => {
    const backend = {
      loadData: vi.fn().mockResolvedValue(null),
      saveData: vi.fn().mockResolvedValue(undefined),
    };
    const store = await ReadingStateStore.load(backend, 1500);
    store.savePosition("a.md", positionAt(0.4));

    await store.destroy();

    expect(backend.saveData).toHaveBeenCalledTimes(1);
  });

  it("serializes a flush after a save in progress", async () => {
    vi.useFakeTimers();
    const delayed = createDelayedBackend();
    const store = await ReadingStateStore.load(delayed.backend, 1500);
    store.savePosition("a.md", positionAt(0.1));
    await vi.advanceTimersByTimeAsync(1500);
    expect(delayed.pending).toHaveLength(1);

    store.savePosition("a.md", positionAt(0.2));
    const flushPromise = store.flush();
    expect(delayed.pending).toHaveLength(1);

    delayed.pending[0]?.resolve();
    await settlePromises();
    expect(delayed.pending).toHaveLength(2);
    delayed.pending[1]?.resolve();
    await flushPromise;

    expect(delayed.getPersisted()?.progress).toBe(0.2);
  });

  it("serializes destroy after a save in progress", async () => {
    vi.useFakeTimers();
    const delayed = createDelayedBackend();
    const store = await ReadingStateStore.load(delayed.backend, 1500);
    store.savePosition("a.md", positionAt(0.1));
    await vi.advanceTimersByTimeAsync(1500);
    expect(delayed.pending).toHaveLength(1);

    store.savePosition("a.md", positionAt(0.2));
    const destroyPromise = store.destroy();
    expect(delayed.pending).toHaveLength(1);

    delayed.pending[0]?.resolve();
    await settlePromises();
    expect(delayed.pending).toHaveLength(2);
    delayed.pending[1]?.resolve();
    await destroyPromise;

    expect(delayed.getPersisted()?.progress).toBe(0.2);
  });
});
