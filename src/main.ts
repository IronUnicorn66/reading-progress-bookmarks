import {
  Menu,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TAbstractFile,
  TFile,
  WorkspaceLeaf,
} from "obsidian";

import {
  DEFAULT_DATA,
  movePath,
  recordPosition,
  ReadingBookmark,
  ReadingProgressData,
  ReadingPosition,
  removePath,
} from "./model";
import { ReadingStateStore } from "./store";
import { createTrackedView, TrackedView } from "./tracker";

const ATTACH_RETRIES = 30;
const ATTACH_RETRY_DELAY_MS = 100;
const SAVE_DELAY_MS = 500;
const RESTORE_SETTLE_MS = 350;
const STORE_DEBOUNCE_MS = 1500;

export default class ReadingProgressPlugin extends Plugin {
  private data: ReadingProgressData = structuredClone(DEFAULT_DATA);
  private readOnly = false;
  private store: ReadingStateStore | null = null;
  private statusEl: HTMLElement | null = null;
  private tracker: TrackedView | null = null;
  private attachGeneration = 0;
  private retryTimer: number | null = null;
  private saveTimer: number | null = null;
  private restoring = false;
  private onScrollBound = (): void => this.onScroll();

  async onload(): Promise<void> {
    this.store = await ReadingStateStore.load(this, STORE_DEBOUNCE_MS);
    this.data = this.store.getData();
    this.readOnly = this.store.isReadOnly();
    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass("reading-progress-status");
    this.statusEl.setText("阅读进度");
    this.registerDomEvent(this.statusEl, "click", (event) => this.openStatusMenu(event));

    this.addCommand({
      id: "set-reading-bookmark",
      name: "添加或更新当前位置书签",
      checkCallback: (checking) => this.withTrackedView(checking, () => this.setBookmark()),
    });
    this.addCommand({
      id: "go-to-reading-bookmark",
      name: "跳转到当前文件书签",
      checkCallback: (checking) =>
        this.withTrackedView(checking, (tracker) => this.goToBookmark(tracker)),
    });
    this.addCommand({
      id: "remove-reading-bookmark",
      name: "删除当前文件书签",
      checkCallback: (checking) =>
        this.withTrackedView(checking, (tracker) => this.removeBookmark(tracker)),
    });

    this.addSettingTab(new ReadingProgressSettingTab(this));
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => this.scheduleAttach(leaf)),
    );
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => this.scheduleAttachForFile(file)),
    );
    this.registerEvent(this.app.workspace.on("layout-change", () => this.scheduleAttach()));
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => this.onRename(file, oldPath)),
    );
    this.registerEvent(this.app.vault.on("delete", (file) => this.onDelete(file)));
    this.registerDomEvent(window, "blur", () => this.captureCurrent());
    this.registerDomEvent(window, "beforeunload", () => this.captureCurrent(true));

    this.app.workspace.onLayoutReady(() => this.scheduleAttach());
  }

  async onunload(): Promise<void> {
    this.captureCurrent();
    this.detachTracker();
    this.cancelRetry();
    await this.flushSave();
    await this.store?.destroy();
  }

  async setAutoResume(value: boolean): Promise<void> {
    this.data.settings.autoResume = value;
    await this.queueSave(true);
  }

  getAutoResume(): boolean {
    return this.data.settings.autoResume;
  }

  private scheduleAttach(leaf?: WorkspaceLeaf | null): void {
    this.captureCurrent();
    this.detachTracker();
    this.cancelRetry();
    const generation = ++this.attachGeneration;
    const targetLeaf = leaf ?? this.app.workspace.getMostRecentLeaf();
    if (!targetLeaf) {
      this.setStatus("阅读进度");
      return;
    }
    this.tryAttach(targetLeaf, generation, 0);
  }

  private scheduleAttachForFile(file: TFile | null): void {
    const leaf = this.app.workspace.getMostRecentLeaf();
    if (!leaf) {
      this.scheduleAttach(null);
      return;
    }

    const view = leaf.view;
    const viewFile = "file" in view && view.file instanceof TFile ? view.file : null;
    if (!file || viewFile?.path === file.path) this.scheduleAttach(leaf);
  }

  private tryAttach(leaf: WorkspaceLeaf, generation: number, attempt: number): void {
    if (generation !== this.attachGeneration) return;
    const tracker = createTrackedView(leaf);
    if (!tracker) {
      if (attempt < ATTACH_RETRIES && this.isSupportedLeaf(leaf)) {
        this.retryTimer = window.setTimeout(
          () => this.tryAttach(leaf, generation, attempt + 1),
          ATTACH_RETRY_DELAY_MS,
        );
      } else {
        this.setStatus(this.isSupportedLeaf(leaf) ? "内容加载中" : "阅读进度");
      }
      return;
    }

    this.tracker = tracker;
    tracker.scrollEl.addEventListener("scroll", this.onScrollBound, { passive: true });
    this.restoreSavedPosition(tracker);
    this.refreshStatusAndMark();
  }

  private restoreSavedPosition(tracker: TrackedView): void {
    if (!this.data.settings.autoResume) return;
    const position = this.data.positions[tracker.file.path];
    if (!position || position.kind !== tracker.kind) return;

    this.restoring = true;
    const fileChanged = position.fileMtime !== tracker.file.stat.mtime;
    tracker.restore(position, fileChanged);
    window.setTimeout(() => {
      this.restoring = false;
      this.refreshStatusAndMark();
    }, RESTORE_SETTLE_MS);
  }

  private onScroll(): void {
    if (!this.tracker || this.restoring) return;
    this.captureCurrent();
    this.refreshStatusAndMark();
  }

  private captureCurrent(saveImmediately = false): void {
    const tracker = this.tracker;
    if (!tracker || this.restoring) return;
    recordPosition(
      this.data,
      tracker.file.path,
      tracker.read(),
      this.data.settings.completionThreshold,
    );
    void this.queueSave(saveImmediately);
  }

  private setBookmark(): void {
    const tracker = this.tracker;
    if (!tracker) return;
    const position = tracker.read();
    const bookmark: ReadingBookmark = { ...position, createdAt: Date.now() };
    recordPosition(
      this.data,
      tracker.file.path,
      position,
      this.data.settings.completionThreshold,
    );
    this.data.bookmarks[tracker.file.path] = bookmark;
    tracker.markBookmark(bookmark);
    this.refreshStatusAndMark();
    void this.queueSave(true);
    new Notice(this.describeBookmark("已保存书签", bookmark));
  }

  private goToBookmark(tracker: TrackedView): void {
    const bookmark = this.data.bookmarks[tracker.file.path];
    if (!bookmark) {
      new Notice("当前文件还没有书签");
      return;
    }
    tracker.restore(bookmark, true);
    tracker.markBookmark(bookmark);
    new Notice(this.describeBookmark("已跳转到书签", bookmark));
  }

  private removeBookmark(tracker: TrackedView): void {
    if (!this.data.bookmarks[tracker.file.path]) {
      new Notice("当前文件还没有书签");
      return;
    }
    delete this.data.bookmarks[tracker.file.path];
    tracker.clearMark();
    this.refreshStatusAndMark();
    void this.queueSave(true);
    new Notice("已删除当前文件书签");
  }

  private refreshStatusAndMark(): void {
    const tracker = this.tracker;
    if (!tracker) return;
    const position = tracker.read();
    const bookmark = this.data.bookmarks[tracker.file.path];
    tracker.markBookmark(bookmark);
    this.setStatus(this.formatStatus(position, bookmark));
  }

  private formatStatus(position: ReadingPosition, bookmark?: ReadingBookmark): string {
    const percent = Math.round(position.progress * 100);
    if (position.kind === "pdf") {
      const page =
        position.page && position.totalPages
          ? `${position.page}/${position.totalPages} 页`
          : "页码加载中";
      const mark = bookmark?.page ? ` · 书签 ${bookmark.page} 页` : "";
      return `PDF ${percent}% · ${page}${mark}`;
    }

    const line =
      position.line && position.totalLines
        ? `${position.line}/${position.totalLines} 行`
        : "行号加载中";
    const mark = bookmark?.line ? ` · 书签 ${bookmark.line} 行` : "";
    return `MD ${percent}% · ${line}${mark}`;
  }

  private describeBookmark(prefix: string, bookmark: ReadingBookmark): string {
    if (bookmark.kind === "pdf" && bookmark.page) return `${prefix}：第 ${bookmark.page} 页`;
    if (bookmark.kind === "markdown" && bookmark.line) return `${prefix}：第 ${bookmark.line} 行`;
    return prefix;
  }

  private openStatusMenu(event: MouseEvent): void {
    const tracker = this.tracker;
    if (!tracker) return;
    const hasBookmark = Boolean(this.data.bookmarks[tracker.file.path]);
    const menu = new Menu();
    menu.addItem((item) =>
      item.setTitle(hasBookmark ? "更新当前位置书签" : "添加当前位置书签")
        .setIcon("bookmark-plus")
        .onClick(() => this.setBookmark()),
    );
    menu.addItem((item) =>
      item.setTitle("跳转到书签")
        .setIcon("locate-fixed")
        .setDisabled(!hasBookmark)
        .onClick(() => this.goToBookmark(tracker)),
    );
    menu.addItem((item) =>
      item.setTitle("删除书签")
        .setIcon("bookmark-minus")
        .setDisabled(!hasBookmark)
        .onClick(() => this.removeBookmark(tracker)),
    );
    menu.showAtMouseEvent(event);
  }

  private withTrackedView(checking: boolean, action: (tracker: TrackedView) => void): boolean {
    if (!this.tracker) return false;
    if (!checking) action(this.tracker);
    return true;
  }

  private isSupportedLeaf(leaf: WorkspaceLeaf): boolean {
    if (leaf.view.getViewType() === "markdown") return true;
    const view = leaf.view;
    return "file" in view && view.file instanceof TFile && view.file.extension === "pdf";
  }

  private detachTracker(): void {
    if (!this.tracker) return;
    this.tracker.scrollEl.removeEventListener("scroll", this.onScrollBound);
    this.tracker.clearMark();
    this.tracker = null;
  }

  private cancelRetry(): void {
    if (this.retryTimer === null) return;
    window.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private setStatus(text: string): void {
    this.statusEl?.setText(text);
    this.statusEl?.setAttr("aria-label", text);
  }

  private onRename(file: TAbstractFile, oldPath: string): void {
    movePath(this.data, oldPath, file.path);
    void this.queueSave(true);
  }

  private onDelete(file: TAbstractFile): void {
    removePath(this.data, file.path);
    void this.queueSave(true);
  }

  private async queueSave(immediate = false): Promise<void> {
    if (this.readOnly) return;
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (immediate) {
      await this.saveData(this.data);
      return;
    }
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.saveData(this.data);
    }, SAVE_DELAY_MS);
  }

  private async flushSave(): Promise<void> {
    if (this.readOnly) return;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.saveData(this.data);
  }
}

class ReadingProgressSettingTab extends PluginSettingTab {
  constructor(private readonly plugin: ReadingProgressPlugin) {
    super(plugin.app, plugin);
  }

  display(): void {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName("自动恢复阅读位置")
      .setDesc("重新打开 Markdown 或 PDF 后回到上次阅读位置。")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.getAutoResume()).onChange(async (value) => {
          await this.plugin.setAutoResume(value);
        }),
      );
  }
}
