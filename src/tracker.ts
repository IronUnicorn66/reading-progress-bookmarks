import { MarkdownView, TFile, WorkspaceLeaf } from "obsidian";

import { calculateProgress, clamp, ReadingPosition } from "./model";

interface CodeMirrorViewLike {
  posAtDOM(node: Node): number;
  state: {
    doc: {
      lineAt(position: number): { number: number };
    };
  };
}

interface EditorWithCodeMirror {
  cm?: CodeMirrorViewLike;
}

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
  restore(position: ReadingPosition, preferAnchor: boolean): void;
  markBookmark(position: ReadingPosition | undefined): void;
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

function createMarkdownTracker(
  leaf: WorkspaceLeaf,
  view: MarkdownView,
  file: TFile,
): TrackedView | null {
  const scrollEl = findMarkdownScroller(view);
  if (!scrollEl) return null;

  const read = (): ReadingPosition => {
    const scrollTop = view.currentMode.getScroll();
    const progress = calculateProgress(scrollTop, scrollEl.scrollHeight, scrollEl.clientHeight);
    const totalLines = Math.max(1, view.editor.lineCount());
    const line = getMarkdownLine(view, scrollEl, progress, totalLines);
    return {
      kind: "markdown",
      progress,
      scrollTop,
      line,
      totalLines,
      updatedAt: Date.now(),
      fileMtime: file.stat.mtime,
    };
  };

  const restore = (position: ReadingPosition, preferAnchor: boolean): void => {
    if (preferAnchor && position.line) {
      scrollMarkdownLineIntoView(view, position.line);
      return;
    }
    view.currentMode.applyScroll(position.scrollTop);
  };

  return {
    kind: "markdown",
    leaf,
    file,
    scrollEl,
    read,
    restore,
    markBookmark: (position) => markMarkdownBookmark(view, position?.line),
    clearMark: () => clearBookmarkMarks(view.containerEl),
  };
}

function createPdfTracker(leaf: WorkspaceLeaf, file: TFile): TrackedView | null {
  const root = leaf.view.containerEl;
  const scrollEl = root.querySelector<HTMLElement>(".pdf-viewer-container");
  if (!scrollEl) return null;

  const read = (): ReadingPosition => {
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
  };

  const restore = (position: ReadingPosition, preferAnchor: boolean): void => {
    if ((preferAnchor || position.page) && position.page) {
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
  };

  return {
    kind: "pdf",
    leaf,
    file,
    scrollEl,
    read,
    restore,
    markBookmark: (position) => markPdfBookmark(scrollEl, position?.page),
    clearMark: () => clearBookmarkMarks(root),
  };
}

function findMarkdownScroller(view: MarkdownView): HTMLElement | null {
  const selector = view.getMode() === "preview" ? ".markdown-preview-view" : ".cm-scroller";
  return view.containerEl.querySelector<HTMLElement>(selector);
}

function getMarkdownLine(
  view: MarkdownView,
  scrollEl: HTMLElement,
  progress: number,
  totalLines: number,
): number {
  if (view.getMode() === "preview") {
    const line = findVisiblePreviewLine(scrollEl);
    if (line !== null) return clamp(line + 1, 1, totalLines);
  } else {
    const line = findVisibleEditorLine(view, scrollEl);
    if (line !== null) return clamp(line, 1, totalLines);
  }
  return Math.round(progress * (totalLines - 1)) + 1;
}

function findVisiblePreviewLine(scrollEl: HTMLElement): number | null {
  const top = scrollEl.getBoundingClientRect().top + 1;
  const blocks = scrollEl.querySelectorAll<HTMLElement>("[data-line]");
  let nearest: { line: number; distance: number } | null = null;

  for (const block of blocks) {
    const line = Number.parseInt(block.dataset.line ?? "", 10);
    if (!Number.isFinite(line)) continue;
    const rect = block.getBoundingClientRect();
    if (rect.bottom < top) continue;
    const distance = Math.abs(rect.top - top);
    if (!nearest || distance < nearest.distance) nearest = { line, distance };
    if (rect.top > top && nearest) break;
  }
  return nearest?.line ?? null;
}

function findVisibleEditorLine(view: MarkdownView, scrollEl: HTMLElement): number | null {
  const top = scrollEl.getBoundingClientRect().top + 1;
  const lines = scrollEl.querySelectorAll<HTMLElement>(".cm-line");
  let lineEl: HTMLElement | null = null;
  for (const candidate of lines) {
    if (candidate.getBoundingClientRect().bottom >= top) {
      lineEl = candidate;
      break;
    }
  }
  if (!lineEl) return null;

  const cm = (view.editor as unknown as EditorWithCodeMirror).cm;
  if (!cm) return null;
  try {
    return cm.state.doc.lineAt(cm.posAtDOM(lineEl)).number;
  } catch {
    return null;
  }
}

function scrollMarkdownLineIntoView(view: MarkdownView, oneBasedLine: number): void {
  const zeroBasedLine = clamp(Math.floor(oneBasedLine) - 1, 0, Math.max(0, view.editor.lastLine()));
  if (view.getMode() !== "preview") {
    view.editor.scrollIntoView(
      { from: { line: zeroBasedLine, ch: 0 }, to: { line: zeroBasedLine, ch: 0 } },
      true,
    );
    return;
  }

  const blocks = Array.from(view.containerEl.querySelectorAll<HTMLElement>("[data-line]"));
  const exact = blocks.find((element) => Number(element.dataset.line) === zeroBasedLine);
  const nearest = exact ?? blocks.reduce<HTMLElement | null>((best, element) => {
    const line = Number(element.dataset.line);
    if (!Number.isFinite(line) || line > zeroBasedLine) return best;
    if (!best || Number(best.dataset.line) < line) return element;
    return best;
  }, null);
  nearest?.scrollIntoView({ block: "center", behavior: "auto" });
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

function markMarkdownBookmark(view: MarkdownView, line: number | undefined): void {
  clearBookmarkMarks(view.containerEl);
  if (!line) return;

  if (view.getMode() === "preview") {
    const target = view.containerEl.querySelector<HTMLElement>(`[data-line="${Math.max(0, line - 1)}"]`);
    target?.classList.add("reading-bookmark-target");
    return;
  }

  const gutters = view.containerEl.querySelectorAll<HTMLElement>(".cm-lineNumbers .cm-gutterElement");
  for (const gutter of gutters) {
    if (gutter.textContent?.trim() === String(line)) {
      gutter.classList.add("reading-bookmark-gutter");
      break;
    }
  }
}

function markPdfBookmark(scrollEl: HTMLElement, page: number | undefined): void {
  clearBookmarkMarks(scrollEl);
  if (!page) return;
  findPdfPage(scrollEl, page)?.classList.add("reading-bookmark-page");
}

function clearBookmarkMarks(root: HTMLElement): void {
  root
    .querySelectorAll(".reading-bookmark-target, .reading-bookmark-gutter, .reading-bookmark-page")
    .forEach((element) =>
      element.classList.remove(
        "reading-bookmark-target",
        "reading-bookmark-gutter",
        "reading-bookmark-page",
      ),
    );
}
