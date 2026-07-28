export interface Messages {
  commandSetBookmark: string;
  commandGoToBookmark: string;
  commandRemoveBookmark: string;
  commandResetProgress: string;
  menuSetBookmark: string;
  menuGoToBookmark: string;
  menuRemoveBookmark: string;
  menuResetProgress: string;
  noticeNoBookmark: string;
  noticeBookmarkRemoved: string;
  noticeProgressReset: string;
  noticeBookmarkSaved: string;
  noticeBookmarkOpened: string;
  noticeDebugLogsDeleted: string;
  noticeDebugLogsDeleteFailed: string;
  settingAutoResumeName: string;
  settingAutoResumeDesc: string;
  settingReuseTabsName: string;
  settingReuseTabsDesc: string;
  settingRestartName: string;
  settingRestartDesc: string;
  settingThresholdName: string;
  settingThresholdDesc: string;
  settingDebugName: string;
  settingDeleteLogsName: string;
  settingDeleteLogsDesc: string;
  settingDeleteLogsButton: string;
  statusLineUnit: string;
  statusPageUnit: string;
  statusLineLoading: string;
  statusPageLoading: string;
  statusBookmark: string;
  debugDescription(path: string): string;
}

export const ZH_MESSAGES: Messages = {
  commandSetBookmark: "添加或更新当前位置书签",
  commandGoToBookmark: "跳转到当前文件书签",
  commandRemoveBookmark: "删除当前文件书签",
  commandResetProgress: "重置当前文件阅读进度",
  menuSetBookmark: "添加或更新当前位置书签",
  menuGoToBookmark: "跳转到书签",
  menuRemoveBookmark: "删除书签",
  menuResetProgress: "重置阅读进度",
  noticeNoBookmark: "当前文件还没有书签",
  noticeBookmarkRemoved: "已删除当前文件书签",
  noticeProgressReset: "已重置当前文件阅读进度",
  noticeBookmarkSaved: "已保存书签",
  noticeBookmarkOpened: "已跳转到书签",
  noticeDebugLogsDeleted: "已删除阅读进度调试日志",
  noticeDebugLogsDeleteFailed: "调试日志删除失败，请查看开发者控制台",
  settingAutoResumeName: "自动恢复阅读位置",
  settingAutoResumeDesc: "重新打开 Markdown 或 PDF 后回到上次阅读位置。",
  settingReuseTabsName: "避免重复打开同一文件",
  settingReuseTabsDesc: "打开已打开的 Markdown 或 PDF 时激活现有标签页。",
  settingRestartName: "读完后从顶部开始",
  settingRestartDesc: "阅读进度达到完成阈值后，下次打开从顶部开始一次。",
  settingThresholdName: "完成阈值",
  settingThresholdDesc: "设置为 50% 到 100%。",
  settingDebugName: "本地调试日志",
  settingDeleteLogsName: "删除调试日志",
  settingDeleteLogsDesc: "删除当前日志和轮转备份，不影响阅读进度与书签。",
  settingDeleteLogsButton: "删除日志",
  statusLineUnit: "行",
  statusPageUnit: "页",
  statusLineLoading: "行号加载中",
  statusPageLoading: "页码加载中",
  statusBookmark: "书签",
  debugDescription: (path) => `选择启用后，记录工作区事件、视图类型和文件路径到 ${path}。不记录正文、选区或凭据。`,
};

const EN_MESSAGES: Messages = {
  commandSetBookmark: "Add or update bookmark at current position",
  commandGoToBookmark: "Go to bookmark in current file",
  commandRemoveBookmark: "Remove bookmark from current file",
  commandResetProgress: "Reset reading progress for current file",
  menuSetBookmark: "Add or update bookmark here",
  menuGoToBookmark: "Go to bookmark",
  menuRemoveBookmark: "Remove bookmark",
  menuResetProgress: "Reset reading progress",
  noticeNoBookmark: "The current file has no bookmark",
  noticeBookmarkRemoved: "Bookmark removed from the current file",
  noticeProgressReset: "Reading progress reset for the current file",
  noticeBookmarkSaved: "Bookmark saved",
  noticeBookmarkOpened: "Moved to bookmark",
  noticeDebugLogsDeleted: "Reading progress debug logs deleted",
  noticeDebugLogsDeleteFailed: "Could not delete debug logs. Check the developer console.",
  settingAutoResumeName: "Resume reading position",
  settingAutoResumeDesc: "Return to the last reading position when reopening Markdown or PDF files.",
  settingReuseTabsName: "Reuse an open tab",
  settingReuseTabsDesc: "Activate an existing tab when opening the same Markdown or PDF file.",
  settingRestartName: "Restart after completion",
  settingRestartDesc: "Open from the top once after reading progress reaches the completion threshold.",
  settingThresholdName: "Completion threshold",
  settingThresholdDesc: "Choose a value from 50% to 100%.",
  settingDebugName: "Local debug logging",
  settingDeleteLogsName: "Delete debug logs",
  settingDeleteLogsDesc: "Delete the current log and its rotated backup without changing progress or bookmarks.",
  settingDeleteLogsButton: "Delete logs",
  statusLineUnit: "lines",
  statusPageUnit: "pages",
  statusLineLoading: "line loading",
  statusPageLoading: "page loading",
  statusBookmark: "bookmark",
  debugDescription: (path) => `When enabled, workspace events, view types, and file paths are written to ${path}. Note content, selections, and credentials are excluded.`,
};

export function getMessages(locale: string): Messages {
  return locale.toLowerCase().startsWith("zh") ? ZH_MESSAGES : EN_MESSAGES;
}
