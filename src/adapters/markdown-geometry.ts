import { clamp, ReadingPosition } from "../model";

export interface VisibleBlock {
  line: number;
  top: number;
  bottom: number;
}

export type MarkdownRestoreTarget =
  | { type: "scroll"; top: number }
  | { type: "line"; line: number };

export function findVisibleLine(blocks: VisibleBlock[], viewportTop: number): number | null {
  for (const block of blocks) {
    if (!Number.isFinite(block.line) || !Number.isFinite(block.bottom)) continue;
    if (block.bottom >= viewportTop) return block.line;
  }
  return null;
}

export function chooseMarkdownRestore(
  position: ReadingPosition,
  fileMtime: number,
  lastLine: number,
): MarkdownRestoreTarget {
  if (position.fileMtime === fileMtime) {
    return { type: "scroll", top: Math.max(0, position.scrollTop) };
  }

  const safeLastLine = Math.max(1, Math.floor(lastLine));
  const estimatedLine = Math.round(clamp(position.progress, 0, 1) * (safeLastLine - 1)) + 1;
  const savedLine = position.line ?? estimatedLine;
  return { type: "line", line: clamp(Math.floor(savedLine), 1, safeLastLine) };
}
