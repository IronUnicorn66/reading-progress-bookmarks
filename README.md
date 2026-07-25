# Reading Progress and Bookmarks

用于长篇 Markdown 与 PDF 的本地阅读进度插件。插件数据保存在自身的 `data.json` 中，不修改笔记正文和 PDF 文件。

## 当前能力

- 状态栏显示 Markdown 阅读百分比、当前行/总行数和书签行号。
- 自动保存 Markdown 阅读位置，切换页面或重启 Obsidian 后恢复。
- Markdown 书签同时保存滚动位置与行号；正文变化后优先按行号恢复。
- 状态栏显示 PDF 阅读百分比、当前页/总页数和书签页码。
- PDF 书签保存页码与页内偏移，并支持自动恢复。
- 文件重命名时迁移进度和书签，文件删除时清理对应状态。

## 使用

点击状态栏中的阅读进度，可添加、跳转或删除当前文件的书签。命令面板也提供以下命令：

- `添加或更新当前位置书签`
- `跳转到当前文件书签`
- `删除当前文件书签`

设置页可关闭“自动恢复阅读位置”。

## 构建

```shell {.line-numbers}
npm install
npm run test
npm run typecheck
npm run build
```

把以下文件复制到 Vault 的 `.obsidian/plugins/reading-progress-bookmarks/` 后，在社区插件设置中启用：

- `main.js`
- `manifest.json`
- `styles.css`

## PDF 兼容性说明

Obsidian 当前公开 Plugin API 没有导出 PDF View。此版本通过内置 PDF.js 页节点 `.page[data-page-number]` 与滚动容器 `.pdf-viewer-container` 读取页码和恢复位置。Obsidian 若调整内部 DOM，需要同步更新选择器。Markdown 路径主要使用公开的 `MarkdownView.currentMode.getScroll()` 与 `applyScroll()`。
