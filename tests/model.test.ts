import { describe, expect, it } from "vitest";

import {
  calculateProgress,
  consumeOpenAction,
  movePath,
  normalizeData,
  recordPosition,
  resetPosition,
} from "../src/model";

function markdownPosition(progress: number) {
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

describe("calculateProgress", () => {
  it("calculates progress from the scrollable distance", () => {
    expect(calculateProgress(400, 1000, 200)).toBe(0.5);
  });

  it("clamps overscroll and treats a short document as complete", () => {
    expect(calculateProgress(-20, 1000, 200)).toBe(0);
    expect(calculateProgress(900, 1000, 200)).toBe(1);
    expect(calculateProgress(0, 200, 200)).toBe(1);
  });
});

describe("normalizeData", () => {
  it("drops invalid entries while preserving valid positions", () => {
    const result = normalizeData({
      autoResume: false,
      positions: {
        "valid.md": {
          kind: "markdown",
          progress: 0.25,
          scrollTop: 120,
          line: 20,
          updatedAt: 10,
          fileMtime: 9,
        },
        "invalid.md": { kind: "web" },
      },
      bookmarks: null,
    });

    expect(result.data.settings.autoResume).toBe(false);
    expect(result.data.positions["valid.md"]?.line).toBe(20);
    expect(result.data.positions["invalid.md"]).toBeUndefined();
    expect(result.data.bookmarks).toEqual({});
  });

  it("migrates version 1 data to version 2 defaults", () => {
    const result = normalizeData({
      version: 1,
      autoResume: false,
      positions: {},
      bookmarks: {},
    });

    expect(result.readOnly).toBe(false);
    expect(result.data.version).toBe(3);
    expect(result.data.settings).toEqual({
      autoResume: false,
      reuseOpenTabs: false,
      completionThreshold: 0.98,
      restartFromTopOnComplete: true,
      debugLogging: false,
    });
  });

  it("enables privacy-sensitive options only when explicitly stored", () => {
    const result = normalizeData({
      version: 2,
      settings: { debugLogging: true, reuseOpenTabs: true },
      positions: {},
      bookmarks: {},
    });

    expect(result.data.settings.debugLogging).toBe(true);
    expect(result.data.settings.reuseOpenTabs).toBe(true);
    expect(result.data.settings.restartFromTopOnComplete).toBe(true);
  });

  it("loads a higher schema version in read-only mode", () => {
    const result = normalizeData({ version: 99, settings: {}, positions: {}, bookmarks: {} });
    expect(result.readOnly).toBe(true);
  });
});

describe("movePath", () => {
  it("moves both reading progress and bookmark state", () => {
    const data = normalizeData({
      positions: {
        "old.md": {
          kind: "markdown",
          progress: 0.25,
          scrollTop: 120,
          updatedAt: 10,
          fileMtime: 9,
        },
      },
      bookmarks: {
        "old.md": {
          kind: "markdown",
          progress: 0.25,
          scrollTop: 120,
          updatedAt: 10,
          createdAt: 10,
          fileMtime: 9,
        },
      },
    }).data;

    movePath(data, "old.md", "new.md");

    expect(data.positions["old.md"]).toBeUndefined();
    expect(data.bookmarks["old.md"]).toBeUndefined();
    expect(data.positions["new.md"]).toBeDefined();
    expect(data.bookmarks["new.md"]).toBeDefined();
  });
});

describe("reading position actions", () => {
  it("restarts from top once after reaching the completion threshold", () => {
    const data = normalizeData(null).data;
    recordPosition(
      data,
      "long.md",
      markdownPosition(0.98),
      data.settings.completionThreshold,
    );

    expect(consumeOpenAction(data, "long.md", {
      deepLink: false,
      autoResume: true,
    })).toEqual({ type: "top" });
    expect(data.positions["long.md"]?.restartFromTopOnNextOpen).toBe(false);
  });

  it("lets a deep link win and consumes the restart marker", () => {
    const data = normalizeData(null).data;
    recordPosition(data, "long.md", markdownPosition(1), 0.98);

    expect(consumeOpenAction(data, "long.md", {
      deepLink: true,
      autoResume: true,
    })).toEqual({ type: "none" });
    expect(data.positions["long.md"]?.restartFromTopOnNextOpen).toBe(false);
  });

  it("resets progress without deleting the quick bookmark", () => {
    const data = normalizeData(null).data;
    recordPosition(data, "long.md", markdownPosition(0.5), 0.98);
    data.bookmarks["long.md"] = {
      ...markdownPosition(0.4),
      createdAt: 10,
    };

    resetPosition(data, "long.md");

    expect(data.positions["long.md"]).toBeUndefined();
    expect(data.bookmarks["long.md"]).toBeDefined();
  });
});
