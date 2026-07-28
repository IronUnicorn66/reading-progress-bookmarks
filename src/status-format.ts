import { type Messages, ZH_MESSAGES } from "./i18n";
import type { ReadingBookmark, ReadingPosition } from "./model";

export function formatReadingStatus(
  position: ReadingPosition,
  bookmark?: ReadingBookmark,
  messages: Messages = ZH_MESSAGES,
): string {
  const percent = Math.round(position.progress * 100);
  if (position.kind === "pdf") {
    const page = position.page && position.totalPages
      ? `${position.page}/${position.totalPages} ${messages.statusPageUnit}`
      : messages.statusPageLoading;
    const mark = bookmark?.page
      ? ` · ${messages.statusBookmark} ${bookmark.page} ${messages.statusPageUnit}`
      : "";
    return `PDF ${percent}% · ${page}${mark}`;
  }

  const line = position.line && position.totalLines
    ? `${position.line}/${position.totalLines} ${messages.statusLineUnit}`
    : messages.statusLineLoading;
  const mark = bookmark?.line
    ? ` · ${messages.statusBookmark} ${bookmark.line} ${messages.statusLineUnit}`
    : "";
  return `MD ${percent}% · ${line}${mark}`;
}
