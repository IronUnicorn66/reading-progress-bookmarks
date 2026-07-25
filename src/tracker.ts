import { MarkdownView, TFile, WorkspaceLeaf } from "obsidian";

import { createMarkdownTracker } from "./adapters/markdown";
import { calculateProgress, clamp, ReadingBookmark, ReadingPosition } from "./model";

interface PdfPagePosition {
  page: number;
  totalPages: number;
  pageOffset: number;
}

export interface TrackedView {
  kind: "markdown" | "pdf";
  leaf: WorkspaceLeaf;
  file: TFile;
  scrollEl: HTMLElement;
  read(): ReadingPosition;
  restore(position: ReadingPosition): void;
  scrollTop(): void;
  markBookmark(bookmark: ReadingBookmark | undefined): void;
  clearMark(): void;
}

export function createTrackedView(leaf: WorkspaceLeaf): TrackedView | null {
  const view = leaf.view;
  const file = "file" in view && view.file instanceof TFile ? view.file : null;
  if (!file) return null;

  if (view instanceof MarkdownView) return createMarkdownTracker(leaf, view, file);
  if (file.extension.toLowerCase() === "pdf" && view.getViewType() === "pdf") {
    return createPdfTracker(leaf, file);
  }
  return null;
}

function createPdfTracker(leaf: WorkspaceLeaf, file: TFile): TrackedView | null {
  const root = leaf.view.containerEl;
  const scrollEl = root.querySelector<HTMLElement>(".pdf-viewer-container");
  if (!scrollEl) return null;

  return {
    kind: "pdf",
    leaf,
    file,
    scrollEl,
    read: () => {
      const visible = getPdfPage(scrollEl);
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
    },
    restore: (position) => restorePdfPosition(scrollEl, position),
    scrollTop: () => scrollEl.scrollTo({ top: 0, behavior: "auto" }),
    markBookmark: (bookmark) => markPdfBookmark(scrollEl, bookmark?.page),
    clearMark: () => clearBookmarkMarks(root),
  };
}

function restorePdfPosition(scrollEl: HTMLElement, position: ReadingPosition): void {
  if (position.page) {
    const page = findPdfPage(scrollEl, position.page);
    if (page) {
      const offset = clamp(position.pageOffset ?? 0, 0, 1) * page.offsetHeight;
      const target =
        scrollEl.scrollTop +
        page.getBoundingClientRect().top -
        scrollEl.getBoundingClientRect().top +
        offset;
      scrollEl.scrollTo({ top: target, behavior: "auto" });
      return;
    }
  }
  scrollEl.scrollTo({ top: position.scrollTop, behavior: "auto" });
}

function getPdfPage(scrollEl: HTMLElement): PdfPagePosition | null {
  const pages = Array.from(scrollEl.querySelectorAll<HTMLElement>(".page[data-page-number]"));
  if (pages.length === 0) return null;

  const top = scrollEl.getBoundingClientRect().top;
  let current = pages[0] ?? null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const page of pages) {
    const rect = page.getBoundingClientRect();
    const distance = rect.bottom < top ? top - rect.bottom : Math.abs(rect.top - top);
    if (distance < bestDistance) {
      bestDistance = distance;
      current = page;
    }
  }
  if (!current) return null;

  const page = Number.parseInt(current.dataset.pageNumber ?? "1", 10);
  const rect = current.getBoundingClientRect();
  return {
    page: Number.isFinite(page) ? page : 1,
    totalPages: pages.length,
    pageOffset: clamp((top - rect.top) / Math.max(1, rect.height), 0, 1),
  };
}

function findPdfPage(scrollEl: HTMLElement, pageNumber: number): HTMLElement | null {
  const safePage = Math.max(1, Math.floor(pageNumber));
  return scrollEl.querySelector<HTMLElement>(`.page[data-page-number="${safePage}"]`);
}

function markPdfBookmark(scrollEl: HTMLElement, page: number | undefined): void {
  clearBookmarkMarks(scrollEl);
  if (!page) return;
  findPdfPage(scrollEl, page)?.classList.add("reading-bookmark-page");
}

function clearBookmarkMarks(root: HTMLElement): void {
  root
    .querySelectorAll(".reading-bookmark-page")
    .forEach((element) => element.classList.remove("reading-bookmark-page"));
}
