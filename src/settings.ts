import { App, Notice, Plugin, PluginSettingTab, Setting } from "obsidian";
import type { ButtonComponent, SettingDefinitionItem } from "obsidian";

import { LocalDebugLogger } from "./debug-logger";
import type { Messages } from "./i18n";
import { ReadingStateStore } from "./store";

interface DeclarativeSettingTabCompat {
  refreshDomState(): void;
}

interface DestructiveButtonCompat {
  setDestructive?: () => void;
}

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

  getSettingDefinitions(): SettingDefinitionItem[] {
    const readOnly = (): boolean => this.store.isReadOnly();
    return [
      {
        name: this.messages.settingAutoResumeName,
        desc: this.messages.settingAutoResumeDesc,
        control: {
          type: "toggle",
          key: "autoResume",
          disabled: readOnly,
        },
      },
      {
        name: this.messages.settingReuseTabsName,
        desc: this.messages.settingReuseTabsDesc,
        control: {
          type: "toggle",
          key: "reuseOpenTabs",
          disabled: readOnly,
        },
      },
      {
        name: this.messages.settingRestartName,
        desc: this.messages.settingRestartDesc,
        control: {
          type: "toggle",
          key: "restartFromTopOnComplete",
          disabled: readOnly,
        },
      },
      {
        name: this.messages.settingThresholdName,
        desc: this.messages.settingThresholdDesc,
        control: {
          type: "slider",
          key: "completionThresholdPercent",
          min: 50,
          max: 100,
          step: 1,
          displayFormat: (value) => `${Math.round(value)}%`,
          disabled: () => readOnly() || !this.store.getData().settings.restartFromTopOnComplete,
        },
      },
      {
        name: this.messages.settingDebugName,
        desc: this.messages.debugDescription(this.debugLogger.getPath()),
        control: {
          type: "toggle",
          key: "debugLogging",
          disabled: readOnly,
        },
      },
      {
        name: this.messages.settingDeleteLogsName,
        desc: this.messages.settingDeleteLogsDesc,
        render: (setting) => {
          this.addDeleteLogsButton(setting);
        },
      },
    ];
  }

  getControlValue(key: string): unknown {
    const settings = this.store.getData().settings;
    switch (key) {
      case "autoResume":
        return settings.autoResume;
      case "reuseOpenTabs":
        return settings.reuseOpenTabs;
      case "restartFromTopOnComplete":
        return settings.restartFromTopOnComplete;
      case "completionThresholdPercent":
        return Math.round(settings.completionThreshold * 100);
      case "debugLogging":
        return settings.debugLogging;
      default:
        return undefined;
    }
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    switch (key) {
      case "autoResume":
        if (typeof value !== "boolean") return;
        this.store.updateSettings({ autoResume: value });
        break;
      case "reuseOpenTabs":
        if (typeof value !== "boolean") return;
        this.store.updateSettings({ reuseOpenTabs: value });
        break;
      case "restartFromTopOnComplete":
        if (typeof value !== "boolean") return;
        this.store.updateSettings({ restartFromTopOnComplete: value });
        await this.flushSettings();
        (this as unknown as DeclarativeSettingTabCompat).refreshDomState();
        return;
      case "completionThresholdPercent":
        if (typeof value !== "number") return;
        this.store.updateSettings({ completionThreshold: value / 100 });
        break;
      case "debugLogging":
        if (typeof value !== "boolean") return;
        await this.setDebugLogging(value);
        return;
      default:
        return;
    }
    await this.flushSettings();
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
          await this.setDebugLogging(debugLogging);
        }),
      );

    const deleteLogsSetting = new Setting(this.containerEl)
      .setName(this.messages.settingDeleteLogsName)
      .setDesc(this.messages.settingDeleteLogsDesc);
    this.addDeleteLogsButton(deleteLogsSetting);
  }

  private addDeleteLogsButton(setting: Setting): void {
    setting.addButton((button) => {
      button
        .setButtonText(this.messages.settingDeleteLogsButton)
        .onClick(async () => this.deleteDebugLogs(button));
      const compatibleButton = button as unknown as DestructiveButtonCompat;
      if (typeof compatibleButton.setDestructive === "function") {
        compatibleButton.setDestructive.call(button);
      } else {
        button.buttonEl.addClass("mod-warning");
      }
    });
  }

  private async deleteDebugLogs(button: ButtonComponent): Promise<void> {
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
  }

  private async setDebugLogging(debugLogging: boolean): Promise<void> {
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
  }

  private async flushSettings(): Promise<void> {
    try {
      await this.store.flush();
    } catch (error) {
      console.error("阅读进度设置保存失败", error);
    }
  }
}
