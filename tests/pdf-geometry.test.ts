import { describe, expect, it, vi } from "vitest";

import { createPdfTracker } from "../src/adapters/pdf";
import {
  choosePdfRestore,
  findCurrentPdfPage,
} from "../src/adapters/pdf-geometry";

describe("PDF 几何计算", () => {
  it("selects the page intersecting the viewport top", () => {
    expect(findCurrentPdfPage([
      { page: 1, top: -900, bottom: -10, height: 890 },
      { page: 2, top: -10, bottom: 990, height: 1000 },
      { page: 3, top: 1010, bottom: 2010, height: 1000 },
    ], 0)).toEqual({ page: 2, totalPages: 3, pageOffset: 0.01 });
  });

  it("selects the next page when adjacent pages meet at the viewport top", () => {
    expect(findCurrentPdfPage([
      { page: 1, top: -1000, bottom: 0, height: 1000 },
      { page: 2, top: 0, bottom: 1000, height: 1000 },
    ], 0)).toEqual({ page: 2, totalPages: 2, pageOffset: 0 });
  });

  it("uses the highest valid page number as total pages", () => {
    expect(findCurrentPdfPage([
      { page: 1, top: -1000, bottom: 0, height: 1000 },
      { page: 5, top: 0, bottom: 1000, height: 1000 },
      { page: 5, top: 1020, bottom: 2020, height: 1000 },
    ], 0)).toEqual({ page: 5, totalPages: 5, pageOffset: 0 });
  });

  it("restores by page and page offset when the page exists", () => {
    expect(choosePdfRestore({
      kind: "pdf",
      progress: 0.5,
      scrollTop: 4000,
      page: 5,
      totalPages: 10,
      pageOffset: 0.25,
      updatedAt: 2,
      fileMtime: 10,
    }, 10, new Set([1, 2, 3, 4, 5]))).toEqual({
      type: "page",
      page: 5,
      pageOffset: 0.25,
    });
  });

  it("falls back to overall scroll when the page is unavailable", () => {
    expect(choosePdfRestore({
      kind: "pdf",
      progress: 0.5,
      scrollTop: 4000,
      page: 5,
      updatedAt: 2,
      fileMtime: 10,
    }, 10, new Set([1, 2]))).toEqual({ type: "scroll", top: 4000 });
  });

  it("reads built-in PDF.js pages and restores a page bookmark", () => {
    const invalidPage = createPdfPage("2invalid", -900, -10, 890);
    const exponentPage = createPdfPage("1e2", -900, -10, 890);
    const hexadecimalPage = createPdfPage("0x10", -900, -10, 890);
    const whitespacePage = createPdfPage(" 3", -900, -10, 890);
    const page = createPdfPage("2", -20, 980, 1000);
    const scrollTo = vi.fn();
    const scrollEl = {
      clientHeight: 100,
      scrollHeight: 5100,
      scrollTop: 1000,
      getBoundingClientRect: () => ({ top: 0 }),
      querySelectorAll: vi.fn(() => [invalidPage, exponentPage, hexadecimalPage, whitespacePage, page]),
      scrollTo,
    };
    const root = {
      querySelector: vi.fn(() => scrollEl),
      querySelectorAll: vi.fn(() => [invalidPage, exponentPage, hexadecimalPage, whitespacePage, page]),
    };
    const tracker = createPdfTracker(
      { view: { containerEl: root } } as never,
      { stat: { mtime: 10 } } as never,
    );

    expect(tracker?.read()).toMatchObject({ page: 2, totalPages: 2, pageOffset: 0.02 });

    tracker?.restore({
      kind: "pdf",
      progress: 0.5,
      scrollTop: 4000,
      page: 2,
      pageOffset: 0.25,
      updatedAt: 2,
      fileMtime: 10,
    });
    tracker?.markBookmark({
      kind: "pdf",
      progress: 0.5,
      scrollTop: 4000,
      page: 2,
      updatedAt: 2,
      fileMtime: 10,
      createdAt: 3,
    });
    tracker?.clearMark();

    expect(scrollTo).toHaveBeenCalledWith({ top: 1230, behavior: "auto" });
    expect(page.classList.add).toHaveBeenCalledWith("reading-bookmark-page");
    expect(page.classList.remove).toHaveBeenCalledWith("reading-bookmark-page");
  });

  it("returns null until at least one valid PDF page is available", () => {
    const invalidPage = createPdfPage("0", -100, 0, 100);
    const scrollEl = {
      querySelectorAll: vi.fn(() => [invalidPage]),
    };
    const root = {
      querySelector: vi.fn(() => scrollEl),
    };

    expect(createPdfTracker(
      { view: { containerEl: root } } as never,
      { stat: { mtime: 10 } } as never,
    )).toBeNull();
  });
});

function createPdfPage(pageNumber: string, top: number, bottom: number, height: number) {
  return {
    classList: { add: vi.fn(), remove: vi.fn() },
    dataset: { pageNumber },
    getBoundingClientRect: () => ({ top, bottom, height }),
  };
}
