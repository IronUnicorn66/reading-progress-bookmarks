import { Plugin } from "obsidian";

import { ReadingProgressSettingTab } from "./settings";
import { ReadingStateStore } from "./store";
import { StatusBarController } from "./status-bar";
import { createTrackedView } from "./tracker";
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
      checkCallback: (checking) => this.runWithTracker(checking, () => this.statusBar?.setBookmark()),
    });
    this.addCommand({
      id: "go-to-reading-bookmark",
      name: "跳转到书签",
      checkCallback: (checking) => this.runWithTracker(checking, () => this.statusBar?.goToBookmark()),
    });
    this.addCommand({
      id: "remove-reading-bookmark",
      name: "删除书签",
      checkCallback: (checking) => this.runWithTracker(checking, () => this.statusBar?.removeBookmark()),
    });
    this.addCommand({
      id: "reset-reading-progress",
      name: "重置阅读进度",
      checkCallback: (checking) => this.runWithTracker(checking, () => this.statusBar?.resetProgress()),
    });

    this.addSettingTab(new ReadingProgressSettingTab(this.app, this, store));
    coordinator.start();
    this.app.workspace.onLayoutReady(() => coordinator.scheduleAttach());
  }

  async onunload(): Promise<void> {
    await this.coordinator?.stop();
    this.coordinator = null;
    this.statusBar?.destroy();
    this.statusBar = null;
    await this.store?.destroy();
    this.store = null;
  }

  private runWithTracker(checking: boolean, action: () => void): boolean {
    if (!this.statusBar?.hasCurrentTracker()) return false;
    if (!checking) action();
    return true;
  }
}
