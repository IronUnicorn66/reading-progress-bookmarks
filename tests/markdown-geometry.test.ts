import { describe, expect, it, vi } from "vitest";

import { createMarkdownTracker } from "../src/adapters/markdown";
import {
  chooseMarkdownRestore,
  findVisibleLine,
} from "../src/adapters/markdown-geometry";

describe("Markdown 几何计算", () => {
  it("waits for the editor document to match the loaded Markdown content", () => {
    const scrollEl = {
      scrollTop: 0,
      clientHeight: 100,
      scrollHeight: 100,
      querySelectorAll: () => [],
    };
    const view = {
      containerEl: { querySelector: () => scrollEl },
      currentMode: { getScroll: () => 0, applyScroll: vi.fn() },
      editor: { lineCount: () => 1, lastLine: () => 0 },
      getMode: () => "source" as const,
      getViewData: () => "one\ntwo\nthree",
    };

    expect(createMarkdownTracker(
      {} as never,
      view as never,
      { stat: { mtime: 20 } } as never,
    )).toBeNull();
  });

  it("accepts a fully loaded one-line Markdown document", () => {
    const scrollEl = {
      scrollTop: 0,
      clientHeight: 100,
      scrollHeight: 100,
      querySelectorAll: () => [],
    };
    const view = {
      containerEl: { querySelector: () => scrollEl },
      currentMode: { getScroll: () => 0, applyScroll: vi.fn() },
      editor: { lineCount: () => 1, lastLine: () => 0 },
      getMode: () => "source" as const,
      getViewData: () => "one line",
    };

    expect(createMarkdownTracker(
      {} as never,
      view as never,
      { stat: { mtime: 20 } } as never,
    )).not.toBeNull();
  });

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

  it("skips a block with zero visible height at the viewport top", () => {
    expect(findVisibleLine([
      { line: 10, top: -20, bottom: 0 },
      { line: 11, top: 0, bottom: 20 },
    ], 0)).toBe(11);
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

  it("uses preview pixels for progress and mode scroll for source line fallback", () => {
    const scrollEl = {
      scrollTop: 4_000,
      clientHeight: 1_000,
      scrollHeight: 10_000,
      getBoundingClientRect: () => ({ top: 0 }),
      querySelectorAll: () => [],
    };
    const view = {
      containerEl: { querySelector: () => scrollEl },
      currentMode: { getScroll: () => 400.5, applyScroll: vi.fn() },
      editor: { lineCount: () => 1_000, lastLine: () => 999, scrollIntoView: vi.fn() },
      getMode: () => "preview" as const,
    };
    const file = { stat: { mtime: 20 } };
    const tracker = createMarkdownTracker({} as never, view as never, file as never);

    expect(tracker?.read()).toMatchObject({
      progress: 4_000 / 9_000,
      scrollTop: 400.5,
      line: 401,
    });
  });

  it("uses preview renderer sections when scroll events precede mode scroll updates", () => {
    const visible = createPreviewBlock(773, undefined);
    const scrollEl = {
      scrollTop: 4_000,
      clientHeight: 1_000,
      scrollHeight: 10_000,
      getBoundingClientRect: () => ({ top: 0 }),
      querySelectorAll: () => [],
    };
    const view = {
      containerEl: { querySelector: () => scrollEl, querySelectorAll: () => [] },
      currentMode: {
        getScroll: () => 0,
        applyScroll: vi.fn(),
        renderer: { sections: [{ start: { line: 773 }, el: visible }] },
      },
      editor: { lineCount: () => 1_000, lastLine: () => 999, scrollIntoView: vi.fn() },
      getMode: () => "preview" as const,
    };
    const file = { stat: { mtime: 20 } };
    const tracker = createMarkdownTracker({} as never, view as never, file as never);

    expect(tracker?.read().line).toBe(774);
    tracker?.markBookmark({
      kind: "markdown",
      progress: 0.4,
      scrollTop: 0,
      line: 774,
      totalLines: 1_000,
      updatedAt: 1,
      fileMtime: 20,
      createdAt: 2,
    });
    expect(visible.classList.add).toHaveBeenCalledWith("reading-bookmark-target");
  });

  it("restores and marks only the current preview document block", () => {
    const embeddedPreview = {};
    const embedded = createPreviewBlock(4, embeddedPreview);
    const current = createPreviewBlock(4, undefined);
    const blocks = [embedded, current];
    const scrollEl = {
      clientHeight: 100,
      scrollHeight: 1000,
      getBoundingClientRect: () => ({ top: 0 }),
      querySelectorAll: () => blocks,
    };
    current.closest.mockReturnValue(scrollEl);
    const containerEl = {
      querySelector: () => scrollEl,
      querySelectorAll: () => blocks,
    };
    const view = {
      containerEl,
      currentMode: { getScroll: () => 0, applyScroll: vi.fn() },
      editor: { lineCount: () => 10, lastLine: () => 9, scrollIntoView: vi.fn() },
      file: { stat: { mtime: 20 } },
      getMode: () => "preview" as const,
    };
    const file = { stat: { mtime: 20 } };
    const tracker = createMarkdownTracker({} as never, view as never, file as never);
    expect(tracker).not.toBeNull();

    tracker?.restore({
      kind: "markdown",
      progress: 0.4,
      scrollTop: 50,
      line: 5,
      totalLines: 10,
      updatedAt: 1,
      fileMtime: 10,
    });
    tracker?.markBookmark({
      kind: "markdown",
      progress: 0.4,
      scrollTop: 50,
      line: 5,
      totalLines: 10,
      updatedAt: 1,
      fileMtime: 10,
      createdAt: 2,
    });

    expect(current.scrollIntoView).toHaveBeenCalledOnce();
    expect(embedded.scrollIntoView).not.toHaveBeenCalled();
    expect(current.classList.add).toHaveBeenCalledWith("reading-bookmark-target");
    expect(embedded.classList.add).not.toHaveBeenCalled();
  });
});

function createPreviewBlock(line: number, previewRoot: object | undefined) {
  return {
    classList: { add: vi.fn(), remove: vi.fn() },
    closest: vi.fn(() => previewRoot),
    dataset: { line: String(line) },
    getBoundingClientRect: () => ({ top: 0, bottom: 20 }),
    scrollIntoView: vi.fn(),
  };
}
