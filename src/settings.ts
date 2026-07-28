import { App, Notice, Plugin, PluginSettingTab, Setting } from "obsidian";

import { LocalDebugLogger } from "./debug-logger";
import type { Messages } from "./i18n";
import { ReadingStateStore } from "./store";

export class ReadingProgressSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    plugin: Plugin,
    private readonly store: ReadingStateStore,
    private readonly debugLogger: LocalDebugLogger,
    private readonly messages: Messages,
  ) {
    super(app, plugin);
  }

  display(): void {
    this.containerEl.empty();
    const settings = this.store.getData().settings;
    const disabled = this.store.isReadOnly();

    new Setting(this.containerEl)
      .setName(this.messages.settingAutoResumeName)
      .setDesc(this.messages.settingAutoResumeDesc)
      .addToggle((toggle) => toggle
        .setValue(settings.autoResume)
        .setDisabled(disabled)
        .onChange(async (autoResume) => {
          this.store.updateSettings({ autoResume });
          await this.flushSettings();
        }),
      );

    new Setting(this.containerEl)
      .setName(this.messages.settingReuseTabsName)
      .setDesc(this.messages.settingReuseTabsDesc)
      .addToggle((toggle) => toggle
        .setValue(settings.reuseOpenTabs)
        .setDisabled(disabled)
        .onChange(async (reuseOpenTabs) => {
          this.store.updateSettings({ reuseOpenTabs });
          await this.flushSettings();
        }),
      );

    new Setting(this.containerEl)
      .setName(this.messages.settingRestartName)
      .setDesc(this.messages.settingRestartDesc)
      .addToggle((toggle) => toggle
        .setValue(settings.restartFromTopOnComplete)
        .setDisabled(disabled)
        .onChange(async (restartFromTopOnComplete) => {
          this.store.updateSettings({ restartFromTopOnComplete });
          await this.flushSettings();
          this.display();
        }),
      );

    new Setting(this.containerEl)
      .setName(this.messages.settingThresholdName)
      .setDesc(this.messages.settingThresholdDesc)
      .addSlider((slider) => slider
        .setLimits(50, 100, 1)
        .setValue(Math.round(settings.completionThreshold * 100))
        .setDynamicTooltip()
        .setDisabled(disabled || !settings.restartFromTopOnComplete)
        .onChange(async (completionThreshold) => {
          this.store.updateSettings({ completionThreshold: completionThreshold / 100 });
          await this.flushSettings();
        }),
      );

    new Setting(this.containerEl)
      .setName(this.messages.settingDebugName)
      .setDesc(this.messages.debugDescription(this.debugLogger.getPath()))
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

    new Setting(this.containerEl)
      .setName(this.messages.settingDeleteLogsName)
      .setDesc(this.messages.settingDeleteLogsDesc)
      .addButton((button) => button
        .setButtonText(this.messages.settingDeleteLogsButton)
        .setWarning()
        .onClick(async () => {
          button.setDisabled(true);
          try {
            await this.debugLogger.clear();
            new Notice(this.messages.noticeDebugLogsDeleted);
          } catch (error) {
            console.error("阅读进度调试日志删除失败", error);
            new Notice(this.messages.noticeDebugLogsDeleteFailed);
          } finally {
            button.setDisabled(false);
          }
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
