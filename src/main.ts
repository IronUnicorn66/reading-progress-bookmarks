import { Plugin } from "obsidian";

import type { ReadingAction } from "./action-availability";
import { ReadingProgressSettingTab } from "./settings";
import { ReadingStateStore } from "./store";
import { StatusBarController } from "./status-bar";
import { createTrackedView } from "./tracker";
import { cleanupReadingProgressPlugin } from "./unload-cleanup";
import { WorkspaceCoordinator } from "./workspace-coordinator";

const STORE_DEBOUNCE_MS = 1500;

export default class ReadingProgressPlugin extends Plugin {
  private store: ReadingStateStore | null = null;
  private coordinator: WorkspaceCoordinator | null = null;
  private statusBar: StatusBarController | null = null;

  async onload(): Promise<void> {
    const store = await ReadingStateStore.load(this, STORE_DEBOUNCE_MS);
    this.store = store;
    const coordinator = new WorkspaceCoordinator(this.app, store, createTrackedView, {
      onTrackerChange: () => this.statusBar?.update(),
      onTrackerUpdate: () => this.statusBar?.update(),
    });
    this.coordinator = coordinator;
    this.statusBar = new StatusBarController(this, store, coordinator);

    this.addCommand({
      id: "set-reading-bookmark",
      name: "添加或更新当前位置书签",
      checkCallback: (checking) => this.runAction(checking, "bookmark", () => this.statusBar?.setBookmark()),
    });
    this.addCommand({
      id: "go-to-reading-bookmark",
      name: "跳转到当前文件书签",
      checkCallback: (checking) => this.runAction(checking, "goToBookmark", () => this.statusBar?.goToBookmark()),
    });
    this.addCommand({
      id: "remove-reading-bookmark",
      name: "删除当前文件书签",
      checkCallback: (checking) => this.runAction(checking, "removeBookmark", () => this.statusBar?.removeBookmark()),
    });
    this.addCommand({
      id: "reset-reading-progress",
      name: "重置当前文件阅读进度",
      checkCallback: (checking) => this.runAction(checking, "resetProgress", () => this.statusBar?.resetProgress()),
    });

    this.addSettingTab(new ReadingProgressSettingTab(this.app, this, store));
    coordinator.start();
    this.app.workspace.onLayoutReady(() => coordinator.scheduleAttach());
  }

  async onunload(): Promise<void> {
    const coordinator = this.coordinator;
    const statusBar = this.statusBar;
    const store = this.store;
    this.coordinator = null;
    this.statusBar = null;
    this.store = null;

    const failures = await cleanupReadingProgressPlugin({
      stopCoordinator: async () => { await coordinator?.stop(); },
      destroyStatusBar: () => statusBar?.destroy(),
      destroyStore: async () => { await store?.destroy(); },
    });
    if (failures.length > 0) console.error("阅读进度插件卸载清理失败", failures);
  }

  private runAction(checking: boolean, action: ReadingAction, callback: () => void): boolean {
    if (!this.statusBar?.canRun(action)) return false;
    if (!checking) callback();
    return true;
  }
}
