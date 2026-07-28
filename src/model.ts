export type DocumentKind = "markdown" | "pdf";

export interface PluginSettings {
  autoResume: boolean;
  reuseOpenTabs: boolean;
  completionThreshold: number;
  restartFromTopOnComplete: boolean;
  debugLogging: boolean;
}

export interface ReadingPosition {
  kind: DocumentKind;
  progress: number;
  scrollTop: number;
  updatedAt: number;
  fileMtime: number;
  restartFromTopOnNextOpen?: boolean;
  mode?: "preview" | "source";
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
  version: 3;
  settings: PluginSettings;
  positions: Record<string, ReadingPosition>;
  bookmarks: Record<string, ReadingBookmark>;
}

export interface NormalizedData {
  data: ReadingProgressData;
  readOnly: boolean;
}

export type OpenAction =
  | { type: "none" }
  | { type: "top" }
  | { type: "restore"; position: ReadingPosition };

export const DEFAULT_DATA: ReadingProgressData = {
  version: 3,
  settings: {
    autoResume: true,
    reuseOpenTabs: false,
    completionThreshold: 0.98,
    restartFromTopOnComplete: true,
    debugLogging: false,
  },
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

export function normalizeData(value: unknown): NormalizedData {
  if (!isRecord(value)) return { data: structuredClone(DEFAULT_DATA), readOnly: false };

  const version = readNumber(value.version, 1);
  const settings = readSettings(value, version);
  return {
    data: {
      version: 3,
      settings,
      positions: readPositionRecord(value.positions),
      bookmarks: readBookmarkRecord(value.bookmarks),
    },
    readOnly: version > 3,
  };
}

export function recordPosition(
  data: ReadingProgressData,
  path: string,
  position: ReadingPosition,
  threshold: number,
): void {
  data.positions[path] = {
    ...position,
    restartFromTopOnNextOpen: position.progress >= threshold,
  };
}

export function consumeOpenAction(
  data: ReadingProgressData,
  path: string,
  options: { deepLink: boolean; autoResume: boolean },
): OpenAction {
  const position = data.positions[path];
  if (!position) return { type: "none" };

  if (options.deepLink) {
    if (position.restartFromTopOnNextOpen) position.restartFromTopOnNextOpen = false;
    return { type: "none" };
  }

  if (position.restartFromTopOnNextOpen) {
    position.restartFromTopOnNextOpen = false;
    return { type: "top" };
  }

  if (options.autoResume) return { type: "restore", position };
  return { type: "none" };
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

export function resetPosition(data: ReadingProgressData, path: string): void {
  delete data.positions[path];
}

export function removePath(data: ReadingProgressData, path: string): void {
  resetPosition(data, path);
  delete data.bookmarks[path];
}

function readSettings(value: Record<string, unknown>, version: number): PluginSettings {
  const settings = isRecord(value.settings) ? value.settings : {};
  const autoResume = version === 1
    ? value.autoResume !== false
    : settings.autoResume !== false;
  return {
    autoResume,
    reuseOpenTabs: settings.reuseOpenTabs === true,
    completionThreshold: readThreshold(settings.completionThreshold),
    restartFromTopOnComplete: settings.restartFromTopOnComplete !== false,
    debugLogging: settings.debugLogging === true,
  };
}

function readThreshold(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_DATA.settings.completionThreshold;
  }
  return clamp(value, 0, 1);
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

  if (typeof value.restartFromTopOnNextOpen === "boolean") {
    position.restartFromTopOnNextOpen = value.restartFromTopOnNextOpen;
  }
  if (value.mode === "preview" || value.mode === "source") position.mode = value.mode;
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
