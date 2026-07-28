import { moment, normalizePath, Plugin } from "obsidian";

import type { ReadingAction } from "./action-availability";
import { LocalDebugLogger } from "./debug-logger";
import { getMessages } from "./i18n";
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
  private debugLogger: LocalDebugLogger | null = null;

  async onload(): Promise<void> {
    const store = await ReadingStateStore.load(this, STORE_DEBOUNCE_MS);
    const messages = getMessages(moment.locale());
    this.store = store;
    const debugLogger = new LocalDebugLogger(
      this.app.vault.adapter,
      normalizePath(`${this.app.vault.configDir}/plugins/${this.manifest.id}/debug.log`),
      store.getData().settings.debugLogging,
    );
    this.debugLogger = debugLogger;
    debugLogger.log("plugin.load", {
      pluginVersion: this.manifest.version,
      settings: { ...store.getData().settings },
      readOnlyStore: store.isReadOnly(),
    });
    const coordinator = new WorkspaceCoordinator(this.app, store, createTrackedView, {
      readFile: (file) => this.app.vault.cachedRead(file),
      onTrackerChange: () => this.statusBar?.update(),
      onTrackerUpdate: (_tracker, position) => this.statusBar?.update(position),
      onDebug: (event, details) => debugLogger.log(event, details),
    });
    this.coordinator = coordinator;
    this.statusBar = new StatusBarController(
      this,
      store,
      coordinator,
      messages,
      (event, details) => debugLogger.log(event, details),
    );

    this.addCommand({
      id: "set-reading-bookmark",
      name: messages.commandSetBookmark,
      checkCallback: (checking) => this.runAction(checking, "bookmark", () => this.statusBar?.setBookmark()),
    });
    this.addCommand({
      id: "go-to-reading-bookmark",
      name: messages.commandGoToBookmark,
      checkCallback: (checking) => this.runAction(checking, "goToBookmark", () => this.statusBar?.goToBookmark()),
    });
    this.addCommand({
      id: "remove-reading-bookmark",
      name: messages.commandRemoveBookmark,
      checkCallback: (checking) => this.runAction(checking, "removeBookmark", () => this.statusBar?.removeBookmark()),
    });
    this.addCommand({
      id: "reset-reading-progress",
      name: messages.commandResetProgress,
      checkCallback: (checking) => this.runAction(checking, "resetProgress", () => this.statusBar?.resetProgress()),
    });

    this.addSettingTab(new ReadingProgressSettingTab(
      this.app,
      this,
      store,
      debugLogger,
      messages,
    ));
    coordinator.start();
    this.app.workspace.onLayoutReady(() => {
      debugLogger.log("workspace.layout-ready");
      coordinator.scheduleAttach();
    });
  }

  onunload(): void {
    void this.performUnload();
  }

  private async performUnload(): Promise<void> {
    const coordinator = this.coordinator;
    const statusBar = this.statusBar;
    const store = this.store;
    const debugLogger = this.debugLogger;
    this.coordinator = null;
    this.statusBar = null;
    this.store = null;
    this.debugLogger = null;
    debugLogger?.log("plugin.unload");

    const failures = await cleanupReadingProgressPlugin({
      stopCoordinator: async () => { await coordinator?.stop(); },
      destroyStatusBar: () => statusBar?.destroy(),
      destroyStore: async () => { await store?.destroy(); },
    });
    if (failures.length > 0) console.error("阅读进度插件卸载清理失败", failures);
    debugLogger?.log("plugin.unload-complete", { failures: failures.length });
    await debugLogger?.flush();
  }

  private runAction(checking: boolean, action: ReadingAction, callback: () => void): boolean {
    if (!this.statusBar?.canRun(action)) return false;
    if (!checking) callback();
    return true;
  }
}
