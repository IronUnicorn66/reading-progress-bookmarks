import { MarkdownView, TFile, WorkspaceLeaf } from "obsidian";

import { createMarkdownTracker } from "./adapters/markdown";
import { createPdfTracker } from "./adapters/pdf";
import { ReadingBookmark, ReadingPosition } from "./model";

export interface TrackedView {
  kind: "markdown" | "pdf";
  leaf: WorkspaceLeaf;
  file: TFile;
  scrollEl: HTMLElement;
  contentSnapshot?: () => string;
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
