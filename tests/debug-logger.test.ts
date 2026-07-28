import { describe, expect, it, vi } from "vitest";

import { LocalDebugLogger, type DebugLogBackend } from "../src/debug-logger";

function createBackend() {
  const files = new Map<string, string>();
  const backend: DebugLogBackend = {
    exists: vi.fn(async (path) => files.has(path)),
    stat: vi.fn(async (path) => {
      const data = files.get(path);
      return data === undefined
        ? null
        : { type: "file" as const, ctime: 0, mtime: 0, size: new TextEncoder().encode(data).byteLength };
    }),
    write: vi.fn(async (path, data) => { files.set(path, data); }),
    append: vi.fn(async (path, data) => { files.set(path, `${files.get(path) ?? ""}${data}`); }),
    remove: vi.fn(async (path) => { files.delete(path); }),
    rename: vi.fn(async (oldPath, newPath) => {
      const data = files.get(oldPath);
      if (data === undefined) throw new Error("missing source");
      files.set(newPath, data);
      files.delete(oldPath);
    }),
  };
  return { backend, files };
}

describe("LocalDebugLogger", () => {
  it("does not create a log while debugging is disabled", async () => {
    const { backend, files } = createBackend();
    const logger = new LocalDebugLogger(backend, "debug.log", false);

    logger.log("plugin.load", { path: "a.md" });
    await logger.flush();

    expect(files.size).toBe(0);
  });

  it("writes structured local events without note content", async () => {
    const { backend, files } = createBackend();
    const logger = new LocalDebugLogger(backend, "debug.log", true);

    logger.log("workspace.active-leaf-change", {
      leaf: { type: "markdown", path: "a.md" },
    });
    await logger.flush();

    const entry = JSON.parse(files.get("debug.log")?.trim() ?? "{}");
    expect(entry).toMatchObject({
      event: "workspace.active-leaf-change",
      leaf: { type: "markdown", path: "a.md" },
    });
    expect(entry.timestamp).toEqual(expect.any(String));
    expect(entry.sessionId).toEqual(expect.any(String));
  });

  it("rotates a full log and keeps one backup", async () => {
    const { backend, files } = createBackend();
    const logger = new LocalDebugLogger(backend, "debug.log", true, 180);

    logger.log("first", { value: "x".repeat(80) });
    await logger.flush();
    logger.log("second", { value: "y".repeat(80) });
    await logger.flush();

    expect(files.get("debug.log.1")).toContain('"event":"first"');
    expect(files.get("debug.log")).toContain('"event":"second"');
  });

  it("deletes the current log and its rotated backup", async () => {
    const { backend, files } = createBackend();
    files.set("debug.log", "current");
    files.set("debug.log.1", "backup");
    const logger = new LocalDebugLogger(backend, "debug.log", false);

    await logger.clear();

    expect(files.has("debug.log")).toBe(false);
    expect(files.has("debug.log.1")).toBe(false);
  });
});
