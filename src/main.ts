import {
  Menu,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
} from "obsidian";

import type { ReadingBookmark, ReadingPosition } from "./model";
import { ReadingStateStore } from "./store";
import { createTrackedView, type TrackedView } from "./tracker";
import { WorkspaceCoordinator } from "./workspace-coordinator";

const STORE_DEBOUNCE_MS = 1500;

export default class ReadingProgressPlugin extends Plugin {
  private store: ReadingStateStore | null = null;
  private coordinator: WorkspaceCoordinator | null = null;
  private statusEl: HTMLElement | null = null;
  private tracker: TrackedView | null = null;

  async onload(): Promise<void> {
    const store = await ReadingStateStore.load(this, STORE_DEBOUNCE_MS);
    this.store = store;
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
    this.coordinator = new WorkspaceCoordinator(this.app, store, createTrackedView, {
      onTrackerChange: (tracker) => {
        this.tracker = tracker;
        if (!tracker) this.setStatus("阅读进度");
      },
      onTrackerUpdate: () => this.refreshStatusAndMark(),
    });
    this.coordinator.start();
    this.app.workspace.onLayoutReady(() => this.coordinator?.scheduleAttach());
  }

  async onunload(): Promise<void> {
    await this.coordinator?.stop();
    this.coordinator = null;
    this.tracker = null;
    await this.store?.destroy();
    this.store = null;
  }

  async setAutoResume(value: boolean): Promise<void> {
    const store = this.store;
    if (!store || store.isReadOnly()) return;
    store.getData().settings.autoResume = value;
    await store.flush();
    await this.saveData(store.getData());
  }

  getAutoResume(): boolean {
    return this.store?.getData().settings.autoResume ?? true;
  }

  private setBookmark(): void {
    const tracker = this.tracker;
    const store = this.store;
    if (!tracker || !store) return;
    const position = tracker.read();
    store.setBookmark(tracker.file.path, position);
    const bookmark = store.getBookmark(tracker.file.path);
    tracker.markBookmark(bookmark);
    this.refreshStatusAndMark();
    this.flushStore();
    if (bookmark) new Notice(this.describeBookmark("已保存书签", bookmark));
  }

  private goToBookmark(tracker: TrackedView): void {
    const bookmark = this.store?.getBookmark(tracker.file.path);
    if (!bookmark) {
      new Notice("当前文件还没有书签");
      return;
    }
    tracker.restore(bookmark);
    tracker.markBookmark(bookmark);
    new Notice(this.describeBookmark("已跳转到书签", bookmark));
  }

  private removeBookmark(tracker: TrackedView): void {
    const store = this.store;
    if (!store?.getBookmark(tracker.file.path)) {
      new Notice("当前文件还没有书签");
      return;
    }
    store.removeBookmark(tracker.file.path);
    tracker.clearMark();
    this.refreshStatusAndMark();
    this.flushStore();
    new Notice("已删除当前文件书签");
  }

  private refreshStatusAndMark(): void {
    const tracker = this.tracker;
    const store = this.store;
    if (!tracker || !store) return;
    const position = tracker.read();
    const bookmark = store.getBookmark(tracker.file.path);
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
    const store = this.store;
    if (!tracker || !store) return;
    const hasBookmark = Boolean(store.getBookmark(tracker.file.path));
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

  private setStatus(text: string): void {
    this.statusEl?.setText(text);
    this.statusEl?.setAttr("aria-label", text);
  }

  private flushStore(): void {
    void this.store?.flush().catch((error: unknown) => {
      console.error("阅读进度保存失败", error);
    });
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
