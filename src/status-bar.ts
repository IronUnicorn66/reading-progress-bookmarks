import { Menu, Notice, Plugin } from "obsidian";

import { canUseReadingAction, type ReadingAction } from "./action-availability";
import type { ReadingBookmark } from "./model";
import { ReadingStateStore } from "./store";
import { formatReadingStatus } from "./status-format";
import { WorkspaceCoordinator } from "./workspace-coordinator";

export class StatusBarController {
  private readonly statusEl: HTMLElement;
  private readonly onClickBound = (event: MouseEvent): void => this.openMenu(event);
  private presentationKey = "";

  constructor(
    plugin: Plugin,
    private readonly store: ReadingStateStore,
    private readonly coordinator: WorkspaceCoordinator,
    private readonly onDebug?: (event: string, details: Record<string, unknown>) => void,
  ) {
    this.statusEl = plugin.addStatusBarItem();
    this.statusEl.addClass("reading-progress-status");
    this.statusEl.addEventListener("click", this.onClickBound);
    this.update();
  }

  canRun(action: ReadingAction): boolean {
    const tracker = this.coordinator.getCurrentTracker();
    return canUseReadingAction(action, {
      hasTracker: tracker !== null,
      hasBookmark: Boolean(tracker && this.store.getBookmark(tracker.file.path)),
    });
  }

  update(): void {
    const tracker = this.coordinator.getCurrentTracker();
    if (!tracker) {
      this.statusEl.setText("");
      this.statusEl.setAttribute("aria-label", "");
      this.statusEl.addClass("is-hidden");
      if (this.presentationKey !== "hidden") {
        this.presentationKey = "hidden";
        this.onDebug?.("status.hidden", {});
      }
      return;
    }

    const bookmark = this.store.getBookmark(tracker.file.path);
    tracker.markBookmark(bookmark);
    const text = formatReadingStatus(tracker.read(), bookmark);
    this.statusEl.setText(text);
    this.statusEl.setAttribute("aria-label", text);
    this.statusEl.removeClass("is-hidden");
    const presentationKey = `visible:${tracker.file.path}`;
    if (this.presentationKey !== presentationKey) {
      this.presentationKey = presentationKey;
      this.onDebug?.("status.visible", {
        path: tracker.file.path,
        kind: tracker.kind,
        text,
      });
    }
  }

  openMenu(event: MouseEvent): void {
    if (!this.canRun("bookmark")) return;
    const menu = new Menu();
    menu.addItem((item) => item
      .setTitle("添加或更新当前位置书签")
      .setIcon("bookmark-plus")
      .onClick(() => this.setBookmark()),
    );
    menu.addItem((item) => item
      .setTitle("跳转到书签")
      .setIcon("locate-fixed")
      .setDisabled(!this.canRun("goToBookmark"))
      .onClick(() => this.goToBookmark()),
    );
    menu.addItem((item) => item
      .setTitle("删除书签")
      .setIcon("bookmark-minus")
      .setDisabled(!this.canRun("removeBookmark"))
      .onClick(() => this.removeBookmark()),
    );
    menu.addItem((item) => item
      .setTitle("重置阅读进度")
      .setIcon("rotate-ccw")
      .onClick(() => this.resetProgress()),
    );
    menu.showAtMouseEvent(event);
  }

  setBookmark(): void {
    const tracker = this.coordinator.getCurrentTracker();
    if (!tracker) return;
    this.store.setBookmark(tracker.file.path, tracker.read());
    const bookmark = this.store.getBookmark(tracker.file.path);
    tracker.markBookmark(bookmark);
    this.update();
    this.flushStore();
    if (bookmark) new Notice(describeBookmark("已保存书签", bookmark));
    this.onDebug?.("bookmark.saved", {
      path: tracker.file.path,
      kind: bookmark?.kind ?? tracker.kind,
    });
  }

  goToBookmark(): void {
    const tracker = this.coordinator.getCurrentTracker();
    const bookmark = this.currentBookmark();
    if (!tracker || !bookmark) {
      if (tracker) new Notice("当前文件还没有书签");
      return;
    }
    tracker.restore(bookmark);
    tracker.markBookmark(bookmark);
    this.update();
    new Notice(describeBookmark("已跳转到书签", bookmark));
    this.onDebug?.("bookmark.opened", { path: tracker.file.path, kind: bookmark.kind });
  }

  removeBookmark(): void {
    const tracker = this.coordinator.getCurrentTracker();
    if (!tracker) return;
    if (!this.store.getBookmark(tracker.file.path)) {
      new Notice("当前文件还没有书签");
      return;
    }
    this.store.removeBookmark(tracker.file.path);
    tracker.clearMark();
    this.update();
    this.flushStore();
    new Notice("已删除当前文件书签");
    this.onDebug?.("bookmark.removed", { path: tracker.file.path });
  }

  resetProgress(): void {
    if (!this.canRun("resetProgress")) return;
    this.coordinator.resetCurrentProgress();
    this.update();
    new Notice("已重置当前文件阅读进度");
    const tracker = this.coordinator.getCurrentTracker();
    this.onDebug?.("progress.reset", { path: tracker?.file.path ?? null });
  }

  destroy(): void {
    this.onDebug?.("status.destroyed", {});
    this.statusEl.removeEventListener("click", this.onClickBound);
    this.statusEl.remove();
  }

  private currentBookmark(): ReadingBookmark | undefined {
    const tracker = this.coordinator.getCurrentTracker();
    return tracker ? this.store.getBookmark(tracker.file.path) : undefined;
  }

  private flushStore(): void {
    void this.store.flush().catch((error: unknown) => {
      console.error("阅读进度保存失败", error);
    });
  }
}

function describeBookmark(prefix: string, bookmark: ReadingBookmark): string {
  if (bookmark.kind === "pdf" && bookmark.page) return `${prefix}：第 ${bookmark.page} 页`;
  if (bookmark.kind === "markdown" && bookmark.line) return `${prefix}：第 ${bookmark.line} 行`;
  return prefix;
}
