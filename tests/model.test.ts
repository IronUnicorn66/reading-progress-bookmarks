import { describe, expect, it } from "vitest";

import { calculateProgress, movePath, normalizeData } from "../src/model";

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
    const data = normalizeData({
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

    expect(data.autoResume).toBe(false);
    expect(data.positions["valid.md"]?.line).toBe(20);
    expect(data.positions["invalid.md"]).toBeUndefined();
    expect(data.bookmarks).toEqual({});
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
    });

    movePath(data, "old.md", "new.md");

    expect(data.positions["old.md"]).toBeUndefined();
    expect(data.bookmarks["old.md"]).toBeUndefined();
    expect(data.positions["new.md"]).toBeDefined();
    expect(data.bookmarks["new.md"]).toBeDefined();
  });
});
