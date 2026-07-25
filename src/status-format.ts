import type { ReadingBookmark, ReadingPosition } from "./model";

export function formatReadingStatus(
  position: ReadingPosition,
  bookmark?: ReadingBookmark,
): string {
  const percent = Math.round(position.progress * 100);
  if (position.kind === "pdf") {
    const page = position.page && position.totalPages
      ? `${position.page}/${position.totalPages} 页`
      : "页码加载中";
    const mark = bookmark?.page ? ` · 书签 ${bookmark.page} 页` : "";
    return `PDF ${percent}% · ${page}${mark}`;
  }

  const line = position.line && position.totalLines
    ? `${position.line}/${position.totalLines} 行`
    : "行号加载中";
  const mark = bookmark?.line ? ` · 书签 ${bookmark.line} 行` : "";
  return `MD ${percent}% · ${line}${mark}`;
}
