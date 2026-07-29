import { MarkdownView, TFile, WorkspaceLeaf } from "obsidian";

import { calculateProgress, clamp, ReadingBookmark, ReadingPosition } from "../model";
import type { TrackedView } from "../tracker";
import {
  chooseMarkdownRestore,
  findVisibleLine,
  VisibleBlock,
} from "./markdown-geometry";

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

interface PreviewSectionLike {
  start?: { line?: number };
  el?: HTMLElement;
}

interface PreviewModeLike {
  renderer?: { sections?: PreviewSectionLike[] };
}

export function createMarkdownTracker(
  leaf: WorkspaceLeaf,
  view: MarkdownView,
  file: TFile,
): TrackedView | null {
  if (!isMarkdownViewReady(view)) return null;
  const scrollEl = findMarkdownScroller(view);
  if (!scrollEl) return null;

  const read = (): ReadingPosition => {
    const modeScroll = view.currentMode.getScroll();
    const progress = calculateProgress(scrollEl.scrollTop, scrollEl.scrollHeight, scrollEl.clientHeight);
    const totalLines = Math.max(1, view.editor.lineCount());
    return {
      kind: "markdown",
      progress,
      scrollTop: modeScroll,
      line: getMarkdownLine(view, scrollEl, modeScroll, progress, totalLines),
      totalLines,
      updatedAt: Date.now(),
      fileMtime: file.stat.mtime,
      mode: view.getMode(),
    };
  };

  return {
    kind: "markdown",
    leaf,
    file,
    scrollEl,
    contentSnapshot: () => getMarkdownViewData(view) ?? "",
    read,
    restore: (position) => restoreMarkdownPosition(view, scrollEl, position),
    scrollTop: () => view.currentMode.applyScroll(0),
    markBookmark: (bookmark) => markMarkdownBookmark(view, scrollEl, bookmark),
    clearMark: () => clearBookmarkMarks(view.containerEl),
  };
}

function isMarkdownViewReady(view: MarkdownView): boolean {
  try {
    const content = getMarkdownViewData(view);
    if (content === null) return true;
    const contentLines = content.split("\n").length;
    return view.editor.lineCount() === contentLines;
  } catch {
    return false;
  }
}

function getMarkdownViewData(view: MarkdownView): string | null {
  const compatibleView = view as Partial<Pick<MarkdownView, "getViewData">>;
  return typeof compatibleView.getViewData === "function"
    ? compatibleView.getViewData()
    : null;
}

function findMarkdownScroller(view: MarkdownView): HTMLElement | null {
  const selector = view.getMode() === "preview" ? ".markdown-preview-view" : ".cm-scroller";
  return view.containerEl.querySelector<HTMLElement>(selector);
}

function getMarkdownLine(
  view: MarkdownView,
  scrollEl: HTMLElement,
  modeScroll: number,
  progress: number,
  totalLines: number,
): number {
  const line = view.getMode() === "preview"
    ? findVisiblePreviewLine(view, scrollEl)
    : findVisibleEditorLine(view, scrollEl);
  if (line !== null) return clamp(line, 1, totalLines);
  if (view.getMode() === "preview" && Number.isFinite(modeScroll)) {
    return clamp(Math.floor(modeScroll) + 1, 1, totalLines);
  }
  return Math.round(progress * (totalLines - 1)) + 1;
}

function findVisiblePreviewLine(view: MarkdownView, scrollEl: HTMLElement): number | null {
  const sections = currentPreviewSections(view);
  const blocks = (sections.length > 0 ? sections : currentPreviewBlocks(scrollEl).map((element) => ({
    line: Number.parseInt(element.dataset.line ?? "", 10),
    element,
  })))
    .map((element): VisibleBlock | null => {
      const rect = element.element.getBoundingClientRect();
      return Number.isFinite(element.line)
        ? { line: element.line + 1, top: rect.top, bottom: rect.bottom }
        : null;
    })
    .filter((block): block is VisibleBlock => block !== null);
  return findVisibleLine(blocks, scrollEl.getBoundingClientRect().top);
}

function findVisibleEditorLine(view: MarkdownView, scrollEl: HTMLElement): number | null {
  const cm = (view.editor as unknown as EditorWithCodeMirror).cm;
  if (!cm) return null;

  const blocks = Array.from(scrollEl.querySelectorAll<HTMLElement>(".cm-line"))
    .map((element): VisibleBlock | null => {
      try {
        const rect = element.getBoundingClientRect();
        return {
          line: cm.state.doc.lineAt(cm.posAtDOM(element)).number,
          top: rect.top,
          bottom: rect.bottom,
        };
      } catch {
        return null;
      }
    })
    .filter((block): block is VisibleBlock => block !== null);
  return findVisibleLine(blocks, scrollEl.getBoundingClientRect().top);
}

function restoreMarkdownPosition(
  view: MarkdownView,
  scrollEl: HTMLElement,
  position: ReadingPosition,
): void {
  const target = chooseMarkdownRestore(
    position,
    view.file?.stat.mtime ?? position.fileMtime,
    view.editor.lastLine() + 1,
  );
  if (target.type === "scroll") {
    view.currentMode.applyScroll(target.top);
    return;
  }

  if (view.getMode() !== "preview") {
    const line = target.line - 1;
    view.editor.scrollIntoView(
      { from: { line, ch: 0 }, to: { line, ch: 0 } },
      true,
    );
    return;
  }

  findPreviewBlock(view, scrollEl, target.line)?.scrollIntoView({ block: "center", behavior: "auto" });
}

function findPreviewBlock(
  view: MarkdownView,
  scrollEl: HTMLElement,
  oneBasedLine: number,
): HTMLElement | null {
  const targetLine = oneBasedLine - 1;
  const sections = currentPreviewSections(view);
  if (sections.length > 0) {
    return sections.reduce<(typeof sections)[number] | null>((nearest, section) => {
      if (section.line > targetLine) return nearest;
      return !nearest || section.line > nearest.line ? section : nearest;
    }, null)?.element ?? null;
  }
  const blocks = currentPreviewBlocks(scrollEl);
  const exact = blocks.find((block) => Number(block.dataset.line) === targetLine);
  if (exact) return exact;

  return blocks.reduce<HTMLElement | null>((nearest, block) => {
    const line = Number(block.dataset.line);
    if (!Number.isFinite(line) || line > targetLine) return nearest;
    if (!nearest || Number(nearest.dataset.line) < line) return block;
    return nearest;
  }, null);
}

function currentPreviewSections(view: MarkdownView): Array<{ line: number; element: HTMLElement }> {
  const sections = (view.currentMode as unknown as PreviewModeLike).renderer?.sections ?? [];
  const positionedSections: Array<{ line: number; element: HTMLElement }> = [];
  for (const section of sections) {
    const line = section.start?.line;
    if (!Number.isFinite(line) || !section.el) continue;
    positionedSections.push({ line: line as number, element: section.el });
  }
  return positionedSections;
}

function currentPreviewBlocks(scrollEl: HTMLElement): HTMLElement[] {
  return Array.from(scrollEl.querySelectorAll<HTMLElement>("[data-line]"))
    .filter((element) => element.closest(".markdown-preview-view") === scrollEl);
}

function markMarkdownBookmark(
  view: MarkdownView,
  scrollEl: HTMLElement,
  bookmark: ReadingBookmark | undefined,
): void {
  clearBookmarkMarks(view.containerEl);
  const line = bookmark?.line;
  if (!line) return;

  if (view.getMode() === "preview") {
    findPreviewBlock(view, scrollEl, line)?.classList.add("reading-bookmark-target");
    return;
  }

  const gutter = Array.from(
    view.containerEl.querySelectorAll<HTMLElement>(".cm-lineNumbers .cm-gutterElement"),
  ).find((element) => element.textContent?.trim() === String(line));
  gutter?.classList.add("reading-bookmark-gutter");
}

function clearBookmarkMarks(root: HTMLElement): void {
  root
    .querySelectorAll(".reading-bookmark-target, .reading-bookmark-gutter")
    .forEach((element) => element.classList.remove("reading-bookmark-target", "reading-bookmark-gutter"));
}
