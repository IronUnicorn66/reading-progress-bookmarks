import {
  consumeOpenAction,
  movePath,
  normalizeData,
  NormalizedData,
  OpenAction,
  ReadingBookmark,
  ReadingPosition,
  ReadingProgressData,
  PluginSettings,
  recordPosition,
  removePath,
  resetPosition as resetStoredPosition,
} from "./model";
import {
  clearPluginTimeout,
  type PluginTimerHandle,
  setPluginTimeout,
} from "./timers";

export interface DataBackend {
  loadData(): Promise<unknown>;
  saveData(data: ReadingProgressData): Promise<void>;
}

export class ReadingStateStore {
  private timer: PluginTimerHandle | null = null;
  private inFlightSave: Promise<void> | null = null;
  private dirty = false;
  private changeVersion = 0;

  private constructor(
    private readonly backend: DataBackend,
    private readonly data: ReadingProgressData,
    private readonly readOnly: boolean,
    private readonly debounceMs: number,
  ) {}

  static async load(backend: DataBackend, debounceMs: number): Promise<ReadingStateStore> {
    const normalized: NormalizedData = normalizeData(await backend.loadData());
    return new ReadingStateStore(backend, normalized.data, normalized.readOnly, debounceMs);
  }

  getData(): ReadingProgressData {
    return this.data;
  }

  isReadOnly(): boolean {
    return this.readOnly;
  }

  getPosition(path: string): ReadingPosition | undefined {
    return this.data.positions[path];
  }

  getBookmark(path: string): ReadingBookmark | undefined {
    return this.data.bookmarks[path];
  }

  updateSettings(settings: Partial<PluginSettings>): void {
    Object.assign(this.data.settings, settings);
    this.scheduleSave();
  }

  setDebugLogging(enabled: boolean): void {
    this.data.settings.debugLogging = enabled;
    this.scheduleSave();
  }

  savePosition(path: string, position: ReadingPosition): void {
    recordPosition(
      this.data,
      path,
      position,
      this.data.settings.restartFromTopOnComplete
        ? this.data.settings.completionThreshold
        : Number.POSITIVE_INFINITY,
    );
    this.scheduleSave();
  }

  setBookmark(path: string, position: ReadingPosition): void {
    recordPosition(
      this.data,
      path,
      position,
      this.data.settings.restartFromTopOnComplete
        ? this.data.settings.completionThreshold
        : Number.POSITIVE_INFINITY,
    );
    this.data.bookmarks[path] = { ...position, createdAt: Date.now() };
    this.scheduleSave();
  }

  removeBookmark(path: string): void {
    if (!this.data.bookmarks[path]) return;
    delete this.data.bookmarks[path];
    this.scheduleSave();
  }

  consumeOpen(path: string, deepLink: boolean): OpenAction {
    const shouldPersist = this.data.positions[path]?.restartFromTopOnNextOpen === true;
    const action = consumeOpenAction(this.data, path, {
      deepLink,
      autoResume: this.data.settings.autoResume,
    });
    if (shouldPersist) this.scheduleSave();
    return action;
  }

  resetPosition(path: string): void {
    if (!this.data.positions[path]) return;
    resetStoredPosition(this.data, path);
    this.scheduleSave();
  }

  renamePath(oldPath: string, newPath: string): void {
    if (oldPath === newPath) return;
    if (!this.data.positions[oldPath] && !this.data.bookmarks[oldPath]) return;
    movePath(this.data, oldPath, newPath);
    this.scheduleSave();
  }

  deletePath(path: string): void {
    if (!this.data.positions[path] && !this.data.bookmarks[path]) return;
    removePath(this.data, path);
    this.scheduleSave();
  }

  async flush(): Promise<void> {
    this.cancelTimer();
    if (!this.dirty || this.readOnly) return;

    if (this.inFlightSave) {
      await this.inFlightSave;
      return this.flush();
    }

    const savedChangeVersion = this.changeVersion;
    const save = this.backend.saveData(this.data);
    this.inFlightSave = save;
    try {
      await save;
      if (this.changeVersion === savedChangeVersion) this.dirty = false;
    } catch (error) {
      this.dirty = true;
      throw error;
    } finally {
      if (this.inFlightSave === save) this.inFlightSave = null;
    }
  }

  async destroy(): Promise<void> {
    this.cancelTimer();
    await this.flush();
  }

  private scheduleSave(): void {
    this.dirty = true;
    this.changeVersion += 1;
    if (this.readOnly) return;

    this.cancelTimer();
    this.timer = setPluginTimeout(() => {
      this.timer = null;
      void this.flush().catch(() => undefined);
    }, this.debounceMs);
  }

  private cancelTimer(): void {
    if (this.timer === null) return;
    clearPluginTimeout(this.timer);
    this.timer = null;
  }
}
