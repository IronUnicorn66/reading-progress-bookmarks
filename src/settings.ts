import { App, Plugin, PluginSettingTab, Setting } from "obsidian";

import { LocalDebugLogger } from "./debug-logger";
import { ReadingStateStore } from "./store";

export class ReadingProgressSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    plugin: Plugin,
    private readonly store: ReadingStateStore,
    private readonly debugLogger: LocalDebugLogger,
  ) {
    super(app, plugin);
  }

  display(): void {
    this.containerEl.empty();
    const settings = this.store.getData().settings;
    const disabled = this.store.isReadOnly();

    new Setting(this.containerEl)
      .setName("自动恢复阅读位置")
      .setDesc("重新打开 Markdown 或 PDF 后回到上次阅读位置。")
      .addToggle((toggle) => toggle
        .setValue(settings.autoResume)
        .setDisabled(disabled)
        .onChange(async (autoResume) => {
          this.store.updateSettings({ autoResume, reuseOpenTabs: settings.reuseOpenTabs });
          await this.flushSettings();
        }),
      );

    new Setting(this.containerEl)
      .setName("避免重复打开同一文件")
      .setDesc("打开已打开的 Markdown 或 PDF 时激活现有标签页。")
      .addToggle((toggle) => toggle
        .setValue(settings.reuseOpenTabs)
        .setDisabled(disabled)
        .onChange(async (reuseOpenTabs) => {
          this.store.updateSettings({ autoResume: settings.autoResume, reuseOpenTabs });
          await this.flushSettings();
        }),
      );

    new Setting(this.containerEl)
      .setName("完成阈值")
      .setDesc("固定为 98%，达到后下次打开从顶部开始。")
      .setDisabled(true);

    new Setting(this.containerEl)
      .setName("本地调试日志")
      .setDesc(`记录工作区事件、视图类型和文件路径到 ${this.debugLogger.getPath()}。不记录正文、选区或凭据。`)
      .addToggle((toggle) => toggle
        .setValue(settings.debugLogging)
        .setDisabled(disabled)
        .onChange(async (debugLogging) => {
          if (debugLogging) {
            this.debugLogger.setEnabled(true);
            this.debugLogger.log("debug.enabled", { source: "settings" });
          } else {
            this.debugLogger.log("debug.disabled", { source: "settings" });
            await this.debugLogger.flush();
            this.debugLogger.setEnabled(false);
          }
          this.store.setDebugLogging(debugLogging);
          await this.flushSettings();
        }),
      );
  }

  private async flushSettings(): Promise<void> {
    try {
      await this.store.flush();
    } catch (error) {
      console.error("阅读进度设置保存失败", error);
    }
  }
}
