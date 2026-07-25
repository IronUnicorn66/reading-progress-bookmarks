export type DocumentKind = "markdown" | "pdf";

export interface ReadingPosition {
  kind: DocumentKind;
  progress: number;
  scrollTop: number;
  updatedAt: number;
  fileMtime: number;
  line?: number;
  totalLines?: number;
  page?: number;
  totalPages?: number;
  pageOffset?: number;
}

export interface ReadingBookmark extends ReadingPosition {
  createdAt: number;
}

export interface ReadingProgressData {
  version: 1;
  autoResume: boolean;
  positions: Record<string, ReadingPosition>;
  bookmarks: Record<string, ReadingBookmark>;
}

export const DEFAULT_DATA: ReadingProgressData = {
  version: 1,
  autoResume: true,
  positions: {},
  bookmarks: {},
};

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function calculateProgress(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): number {
  const available = scrollHeight - clientHeight;
  if (available <= 0) return 1;
  return clamp(scrollTop / available, 0, 1);
}

export function normalizeData(value: unknown): ReadingProgressData {
  if (!isRecord(value)) return structuredClone(DEFAULT_DATA);

  return {
    version: 1,
    autoResume: value.autoResume !== false,
    positions: readPositionRecord(value.positions),
    bookmarks: readBookmarkRecord(value.bookmarks),
  };
}

export function movePath(data: ReadingProgressData, oldPath: string, newPath: string): void {
  const position = data.positions[oldPath];
  if (position) {
    data.positions[newPath] = position;
    delete data.positions[oldPath];
  }

  const bookmark = data.bookmarks[oldPath];
  if (bookmark) {
    data.bookmarks[newPath] = bookmark;
    delete data.bookmarks[oldPath];
  }
}

function readPositionRecord(value: unknown): Record<string, ReadingPosition> {
  if (!isRecord(value)) return {};

  const result: Record<string, ReadingPosition> = {};
  for (const [path, item] of Object.entries(value)) {
    const position = readPosition(item);
    if (position) result[path] = position;
  }
  return result;
}

function readBookmarkRecord(value: unknown): Record<string, ReadingBookmark> {
  if (!isRecord(value)) return {};

  const result: Record<string, ReadingBookmark> = {};
  for (const [path, item] of Object.entries(value)) {
    const position = readPosition(item);
    if (!position || !isRecord(item)) continue;
    result[path] = {
      ...position,
      createdAt: readNumber(item.createdAt, position.updatedAt),
    };
  }
  return result;
}

function readPosition(value: unknown): ReadingPosition | null {
  if (!isRecord(value) || (value.kind !== "markdown" && value.kind !== "pdf")) {
    return null;
  }

  const position: ReadingPosition = {
    kind: value.kind,
    progress: clamp(readNumber(value.progress, 0), 0, 1),
    scrollTop: Math.max(0, readNumber(value.scrollTop, 0)),
    updatedAt: readNumber(value.updatedAt, 0),
    fileMtime: readNumber(value.fileMtime, 0),
  };

  copyOptionalNumber(value, position, "line", 1);
  copyOptionalNumber(value, position, "totalLines", 1);
  copyOptionalNumber(value, position, "page", 1);
  copyOptionalNumber(value, position, "totalPages", 1);
  copyOptionalNumber(value, position, "pageOffset", 0, 1);
  return position;
}

function copyOptionalNumber(
  source: Record<string, unknown>,
  target: ReadingPosition,
  key: "line" | "totalLines" | "page" | "totalPages" | "pageOffset",
  min: number,
  max = Number.POSITIVE_INFINITY,
): void {
  const value = source[key];
  if (typeof value === "number" && Number.isFinite(value)) {
    target[key] = clamp(value, min, max);
  }
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
