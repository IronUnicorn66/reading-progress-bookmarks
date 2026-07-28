import { Menu, Notice, Plugin } from "obsidian";

import {
  canUseReadingAction,
  shouldOpenStatusMenu,
  type ReadingAction,
} from "./action-availability";
import type { Messages } from "./i18n";
import type { ReadingBookmark, ReadingPosition } from "./model";
import { ReadingStateStore } from "./store";
import { formatReadingStatus } from "./status-format";
import { WorkspaceCoordinator } from "./workspace-coordinator";

export class StatusBarController {
  private readonly statusEl: HTMLElement;
  private presentationKey = "";

  constructor(
    plugin: Plugin,
    private readonly store: ReadingStateStore,
    private readonly coordinator: WorkspaceCoordinator,
    private readonly messages: Messages,
    private readonly onDebug?: (event: string, details: Record<string, unknown>) => void,
  ) {
    this.statusEl = plugin.addStatusBarItem();
    this.statusEl.addClass("reading-progress-status");
    this.statusEl.setAttribute("role", "button");
    plugin.registerDomEvent(this.statusEl, "click", (event) => this.openMenu(event));
    plugin.registerDomEvent(this.statusEl, "keydown", (event) => {
      if (!shouldOpenStatusMenu(event)) return;
      event.preventDefault();
      this.openMenuAtStatus();
    });
    this.update();
  }

  canRun(action: ReadingAction): boolean {
    const tracker = this.coordinator.getCurrentTracker();
    return canUseReadingAction(action, {
      hasTracker: tracker !== null,
      hasBookmark: Boolean(tracker && this.store.getBookmark(tracker.file.path)),
    });
  }

  update(position?: ReadingPosition): void {
    const tracker = this.coordinator.getCurrentTracker();
    if (!tracker) {
      this.statusEl.setText("");
      this.statusEl.setAttribute("aria-label", "");
      this.statusEl.tabIndex = -1;
      this.statusEl.addClass("is-hidden");
      if (this.presentationKey !== "hidden") {
        this.presentationKey = "hidden";
        this.onDebug?.("status.hidden", {});
      }
      return;
    }

    const bookmark = this.store.getBookmark(tracker.file.path);
    tracker.markBookmark(bookmark);
    const text = formatReadingStatus(position ?? tracker.read(), bookmark, this.messages);
    this.statusEl.setText(text);
    this.statusEl.setAttribute("aria-label", text);
    this.statusEl.removeClass("is-hidden");
    this.statusEl.tabIndex = 0;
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
    const menu = this.createMenu();
    if (!menu) return;
    menu.showAtMouseEvent(event);
  }

  private openMenuAtStatus(): void {
    const menu = this.createMenu();
    if (!menu) return;
    const rect = this.statusEl.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.top });
  }

  private createMenu(): Menu | null {
    if (!this.canRun("bookmark")) return null;
    const menu = new Menu();
    menu.addItem((item) => item
      .setTitle(this.messages.menuSetBookmark)
      .setIcon("bookmark-plus")
      .onClick(() => this.setBookmark()),
    );
    menu.addItem((item) => item
      .setTitle(this.messages.menuGoToBookmark)
      .setIcon("locate-fixed")
      .setDisabled(!this.canRun("goToBookmark"))
      .onClick(() => this.goToBookmark()),
    );
    menu.addItem((item) => item
      .setTitle(this.messages.menuRemoveBookmark)
      .setIcon("bookmark-minus")
      .setDisabled(!this.canRun("removeBookmark"))
      .onClick(() => this.removeBookmark()),
    );
    menu.addItem((item) => item
      .setTitle(this.messages.menuResetProgress)
      .setIcon("rotate-ccw")
      .onClick(() => this.resetProgress()),
    );
    return menu;
  }

  setBookmark(): void {
    const tracker = this.coordinator.getCurrentTracker();
    if (!tracker) return;
    this.store.setBookmark(tracker.file.path, tracker.read());
    const bookmark = this.store.getBookmark(tracker.file.path);
    tracker.markBookmark(bookmark);
    this.update();
    this.flushStore();
    if (bookmark) new Notice(describeBookmark(
      this.messages.noticeBookmarkSaved,
      bookmark,
      this.messages,
    ));
    this.onDebug?.("bookmark.saved", {
      path: tracker.file.path,
      kind: bookmark?.kind ?? tracker.kind,
    });
  }

  goToBookmark(): void {
    const tracker = this.coordinator.getCurrentTracker();
    const bookmark = this.currentBookmark();
    if (!tracker || !bookmark) {
      if (tracker) new Notice(this.messages.noticeNoBookmark);
      return;
    }
    tracker.restore(bookmark);
    tracker.markBookmark(bookmark);
    this.update();
    new Notice(describeBookmark(
      this.messages.noticeBookmarkOpened,
      bookmark,
      this.messages,
    ));
    this.onDebug?.("bookmark.opened", { path: tracker.file.path, kind: bookmark.kind });
  }

  removeBookmark(): void {
    const tracker = this.coordinator.getCurrentTracker();
    if (!tracker) return;
    if (!this.store.getBookmark(tracker.file.path)) {
      new Notice(this.messages.noticeNoBookmark);
      return;
    }
    this.store.removeBookmark(tracker.file.path);
    tracker.clearMark();
    this.update();
    this.flushStore();
    new Notice(this.messages.noticeBookmarkRemoved);
    this.onDebug?.("bookmark.removed", { path: tracker.file.path });
  }

  resetProgress(): void {
    if (!this.canRun("resetProgress")) return;
    this.coordinator.resetCurrentProgress();
    this.update();
    new Notice(this.messages.noticeProgressReset);
    const tracker = this.coordinator.getCurrentTracker();
    this.onDebug?.("progress.reset", { path: tracker?.file.path ?? null });
  }

  destroy(): void {
    this.onDebug?.("status.destroyed", {});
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

function describeBookmark(
  prefix: string,
  bookmark: ReadingBookmark,
  messages: Messages,
): string {
  if (bookmark.kind === "pdf" && bookmark.page) {
    return `${prefix}: ${bookmark.page} ${messages.statusPageUnit}`;
  }
  if (bookmark.kind === "markdown" && bookmark.line) {
    return `${prefix}: ${bookmark.line} ${messages.statusLineUnit}`;
  }
  return prefix;
}
