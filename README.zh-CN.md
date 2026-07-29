# Reading Progress and Bookmarks

[English](https://github.com/IronUnicorn66/reading-progress-bookmarks/blob/main/README.md)

Obsidian 桌面端阅读进度插件。它会记住 Markdown 和 PDF 的阅读位置，并为每个文件保留一个快速书签。

## 快速开始

1. 打开“设置 → 社区插件 → 浏览”。
2. 搜索 `Reading Progress and Bookmarks`，安装并启用。
3. 打开 Markdown 或 PDF 开始阅读，状态栏会显示当前进度。
4. 下次重新打开文件时，插件自动回到上次位置。
5. 点击状态栏进度，可以添加、跳转、删除书签或重置进度。

Markdown 状态栏示例：

`MD 47% · 859/1755 行 · 书签 620 行`

PDF 状态栏示例：

`PDF 57% · 20/34 页 · 书签 18 页`

![状态栏中的阅读进度](https://raw.githubusercontent.com/IronUnicorn66/reading-progress-bookmarks/main/media/reading-progress.png)

## 日常使用

### 继续上次阅读

插件在滚动时记录当前位置，普通打开文件时自动恢复。标题链接、块引用链接和 PDF `#page=` 页码链接优先，不会被历史进度覆盖。

![重新打开笔记并恢复到上次位置](https://raw.githubusercontent.com/IronUnicorn66/reading-progress-bookmarks/main/media/restore-progress.gif)

阅读达到完成阈值后，下一次普通打开可以从顶部开始一次。这个行为可以关闭，阈值也可以调整。

### 使用快速书签

每个文件只保留一个快速书签。点击状态栏进度或使用命令面板，可以：

- 在当前位置添加或更新书签。
- 跳转到书签。
- 删除书签。
- 重置阅读进度，同时保留书签。

插件会标记书签所在的 Markdown 段落或 PDF 页面。

![命令面板中的书签命令](https://raw.githubusercontent.com/IronUnicorn66/reading-progress-bookmarks/main/media/commands.png)

## 设置

- **自动恢复阅读位置**：继续记录位置，同时控制普通打开时是否自动恢复。
- **避免重复打开同一文件**：聚焦已经打开的同路径标签页，默认关闭。
- **读完后从顶部开始**：完成阈值可在 `50%` 到 `100%` 之间调整。
- **本地调试日志**：启用后才记录本地诊断事件。
- **删除调试日志**：删除 `debug.log` 和 `debug.log.1`，不影响阅读进度。

## 隐私与数据

插件不会修改 Markdown 正文、frontmatter 或 PDF 文件。阅读数据只保存在本地：

`<Vault>/.obsidian/plugins/reading-progress-bookmarks/data.json`

调试日志默认关闭。启用后可能记录 Vault 相对路径、视图类型、工作区事件和插件设置；不会记录笔记正文、选区、API Key、Cookie 或账号凭据。

## 兼容性

- 仅支持 Obsidian 桌面端，包括 macOS、Windows 和 Linux。
- 已在 macOS Obsidian 1.12.7 验证，欢迎补充 Windows 和 Linux 测试反馈。
- Markdown 支持阅读视图、实时预览和源码模式。
- PDF 支持 Obsidian 原生阅读器，并按兼容 PDF++ 设计。
- PDF 页码检测依赖内置 PDF.js 元素；Obsidian 或 PDF++ 更新后，PDF 恢复或标记可能需要适配。

## 手动安装

从 [GitHub 最新版本](https://github.com/IronUnicorn66/reading-progress-bookmarks/releases/latest) 下载 `main.js`、`manifest.json` 和 `styles.css`，复制到 `<Vault>/.obsidian/plugins/reading-progress-bookmarks/`，重新加载 Obsidian 后启用插件。

## 开发

需要 Node.js 20 或更高版本。依次执行 `npm install`、`npm test`、`npm run lint` 和 `npm run build`。

## 反馈问题

请在 [GitHub Issues](https://github.com/IronUnicorn66/reading-progress-bookmarks/issues) 提供 Obsidian 版本、操作系统、文件类型、视图模式和复现步骤。阅读恢复问题可以临时启用本地调试日志，分享前请检查其中的文件路径。

## 许可证

使用 [MIT License](https://github.com/IronUnicorn66/reading-progress-bookmarks/blob/main/LICENSE)。调研过的项目与许可证记录见 [UPSTREAM.md](https://github.com/IronUnicorn66/reading-progress-bookmarks/blob/main/UPSTREAM.md)。
