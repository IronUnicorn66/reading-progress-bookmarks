import { TFile, WorkspaceLeaf } from "obsidian";

import { calculateProgress, ReadingPosition } from "../model";
import type { TrackedView } from "../tracker";
import {
  choosePdfRestore,
  findCurrentPdfPage,
  PdfPageBox,
} from "./pdf-geometry";

const PDF_SCROLL_SELECTOR = ".pdf-viewer-container";
const PDF_PAGE_SELECTOR = ".page[data-page-number]";

export function createPdfTracker(leaf: WorkspaceLeaf, file: TFile): TrackedView | null {
  const root = leaf.view.containerEl;
  const scrollEl = root.querySelector<HTMLElement>(PDF_SCROLL_SELECTOR);
  if (!scrollEl || pdfPages(scrollEl).length === 0) return null;

  return {
    kind: "pdf",
    leaf,
    file,
    scrollEl,
    read: () => readPdfPosition(scrollEl, file),
    restore: (position) => restorePdfPosition(scrollEl, position, file.stat.mtime),
    scrollTop: () => scrollEl.scrollTo({ top: 0, behavior: "auto" }),
    markBookmark: (bookmark) => markPdfBookmark(scrollEl, bookmark?.page),
    clearMark: () => clearBookmarkMarks(root),
  };
}

function readPdfPosition(scrollEl: HTMLElement, file: TFile): ReadingPosition {
  const visible = findCurrentPdfPage(pdfPageBoxes(scrollEl), scrollEl.getBoundingClientRect().top);
  return {
    kind: "pdf",
    progress: calculateProgress(scrollEl.scrollTop, scrollEl.scrollHeight, scrollEl.clientHeight),
    scrollTop: scrollEl.scrollTop,
    page: visible?.page,
    totalPages: visible?.totalPages,
    pageOffset: visible?.pageOffset,
    updatedAt: Date.now(),
    fileMtime: file.stat.mtime,
  };
}

function restorePdfPosition(
  scrollEl: HTMLElement,
  position: ReadingPosition,
  fileMtime: number,
): void {
  const pages = pdfPages(scrollEl);
  const target = choosePdfRestore(position, fileMtime, new Set(pages.map(({ page }) => page)));
  if (target.type === "scroll") {
    scrollEl.scrollTo({ top: target.top, behavior: "auto" });
    return;
  }

  const page = pages.find((candidate) => candidate.page === target.page);
  if (!page) {
    scrollEl.scrollTo({ top: Math.max(0, position.scrollTop), behavior: "auto" });
    return;
  }

  const pageRect = page.element.getBoundingClientRect();
  const scrollRect = scrollEl.getBoundingClientRect();
  const targetTop = scrollEl.scrollTop + pageRect.top - scrollRect.top + pageRect.height * target.pageOffset;
  scrollEl.scrollTo({ top: targetTop, behavior: "auto" });
}

function markPdfBookmark(scrollEl: HTMLElement, pageNumber: number | undefined): void {
  clearBookmarkMarks(scrollEl);
  const page = pdfPages(scrollEl).find((candidate) => candidate.page === Math.floor(pageNumber ?? 0));
  page?.element.classList.add("reading-bookmark-page");
}

function clearBookmarkMarks(root: HTMLElement): void {
  root
    .querySelectorAll(".reading-bookmark-page")
    .forEach((element) => element.classList.remove("reading-bookmark-page"));
}

interface PdfPageElement {
  page: number;
  element: HTMLElement;
}

function pdfPages(scrollEl: HTMLElement): PdfPageElement[] {
  return Array.from(scrollEl.querySelectorAll<HTMLElement>(PDF_PAGE_SELECTOR))
    .map((element) => ({ element, page: readPdfPageNumber(element.dataset.pageNumber) }))
    .filter((page): page is PdfPageElement => page.page !== null);
}

function readPdfPageNumber(value: string | undefined): number | null {
  if (value === undefined || !/^[1-9]\d*$/.test(value)) return null;
  const page = Number(value);
  return Number.isSafeInteger(page) ? page : null;
}

function pdfPageBoxes(scrollEl: HTMLElement): PdfPageBox[] {
  return pdfPages(scrollEl).map(({ element, page }) => {
    const rect = element.getBoundingClientRect();
    return { page, top: rect.top, bottom: rect.bottom, height: rect.height };
  });
}
