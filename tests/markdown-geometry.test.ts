import { describe, expect, it } from "vitest";
import {
  chooseMarkdownRestore,
  findVisibleLine,
} from "../src/adapters/markdown-geometry";

describe("Markdown 几何计算", () => {
  it("returns the first visible source line", () => {
    expect(findVisibleLine([
      { line: 10, top: -20, bottom: -1 },
      { line: 11, top: 0, bottom: 20 },
      { line: 12, top: 20, bottom: 40 },
    ], 0)).toBe(11);
  });

  it("accepts a block that crosses the viewport top", () => {
    expect(findVisibleLine([
      { line: 10, top: -20, bottom: 1 },
      { line: 11, top: 1, bottom: 20 },
    ], 0)).toBe(10);
  });

  it("uses exact scroll when the file did not change", () => {
    expect(chooseMarkdownRestore({
      kind: "markdown",
      progress: 0.4,
      scrollTop: 500,
      line: 40,
      totalLines: 100,
      updatedAt: 2,
      fileMtime: 10,
    }, 10, 99)).toEqual({ type: "scroll", top: 500 });
  });

  it("estimates a line when a changed file has no saved line", () => {
    expect(chooseMarkdownRestore({
      kind: "markdown",
      progress: 0.5,
      scrollTop: 500,
      updatedAt: 2,
      fileMtime: 10,
    }, 20, 99)).toEqual({ type: "line", line: 50 });
  });

  it("uses a clamped line after the file changes", () => {
    expect(chooseMarkdownRestore({
      kind: "markdown",
      progress: 0.9,
      scrollTop: 500,
      line: 120,
      totalLines: 100,
      updatedAt: 2,
      fileMtime: 10,
    }, 20, 99)).toEqual({ type: "line", line: 99 });
  });
});
