# Reading Progress and Bookmarks

[English](https://github.com/IronUnicorn66/reading-progress-bookmarks/blob/main/README.md)

面向 Obsidian 桌面端的阅读进度插件。它记录长篇 Markdown 与 PDF 的阅读位置，并为每个文件提供一个快速书签。1.0.0 版本已在 macOS Obsidian 1.12.7 验证。

插件只写入自身的 `data.json`，不修改 Markdown 正文、frontmatter 或 PDF 文件。

## 功能

### Markdown

- 支持阅读视图、实时预览和源码模式。
- 状态栏格式：`MD 47% · 859/1755 行 · 书签 620 行`。
- 自动记录滚动位置、当前源码行和总行数。
- 恢复时优先使用行号；文档发生小幅变化后仍可回到相近段落。
- 书签所在段落显示黄色左侧标记。
- 标题链接和块引用链接优先于历史阅读位置。

### PDF

- 支持 Obsidian 原生 PDF 阅读器，并兼容当前 Vault 使用的 PDF++。
- 状态栏格式：`PDF 57% · 20/34 页 · 书签 18 页`。
- 记录当前页、总页数和页内偏移。
- 书签页显示黄色边框。
- `#page=` 页码链接优先于历史阅读位置。
- PDF.js 延迟重建 Viewer 时会有界重放恢复位置；用户开始滚动后立即交还控制权。

### 通用规则

- 普通打开文件时自动恢复上次位置。
- 每个文件只保留一个快速书签；再次保存会覆盖旧书签。
- 阅读进度达到设置的完成阈值后，下一次普通打开从顶部开始一次；该行为可以关闭。
- 可选择复用已打开的同一路径标签页；该选项默认关闭。
- 同一文件的多个标签页共享文件级进度和书签。
- 文件重命名时迁移记录，文件删除时清理对应记录。
- 有效文件的历史记录不按时间或数量清理。

## 状态栏与命令

点击状态栏中的阅读状态可打开操作菜单。命令面板提供四个命令：

- `添加或更新当前位置书签`
- `跳转到当前文件书签`
- `删除当前文件书签`
- `重置当前文件阅读进度`

重置阅读进度不会删除快速书签。

## 设置

- **自动恢复阅读位置**：关闭后继续记录位置，但普通打开文件时不自动跳转。
- **避免重复打开同一文件**：默认关闭；开启后再次打开同一路径时聚焦已有标签页。
- **读完后从顶部开始**：默认开启，完成阈值默认为 `98%`，可调整为 `50%` 到 `100%`。
- **本地调试日志**：默认关闭，仅在用户选择启用后记录。
- **删除调试日志**：删除 `debug.log` 和 `debug.log.1`，不影响阅读进度与书签。

## 本地调试日志

日志保存在 `<Vault>/.obsidian/plugins/reading-progress-bookmarks/debug.log`，旧日志轮换到 `debug.log.1`。每个文件上限约为 `512 KB`。

日志使用 JSON Lines，记录插件加载、工作区事件、根工作区 leaf、目标 leaf、tracker 挂载与解除、状态栏显示状态及书签操作。日志包含文件路径和视图类型，不包含笔记正文、选区、API Key、Cookie 或账号凭据。

复现问题后可以用这两个日志文件分析。日志可能包含 Vault 相对路径，分享前应检查并按需脱敏。关闭“本地调试日志”后停止新增记录，已有日志可通过设置页的“删除调试日志”按钮清除。

## 数据位置

数据保存在：

`<Vault>/.obsidian/plugins/reading-progress-bookmarks/data.json`

`data.json` 使用版本化结构，包含设置、文件位置和快速书签。滚动测量按动画帧合并，持久化更新以 `1500 ms` 合并写入，并在切换阅读页、窗口失焦和插件卸载时刷新。

如需备份阅读状态，复制该 `data.json` 即可。不要在 Obsidian 运行时手工编辑它。

## 构建

要求 Node.js 和 npm。

```shell {.line-numbers}
npm install
npm test
npm run lint
npm run build
```

生产构建生成 `main.js`。

## 手动安装

插件已进入 Obsidian 社区插件目录，可在“设置 → 社区插件 → 浏览”中搜索 `Reading Progress and Bookmarks` 安装。

1. 在目标 Vault 中创建 `.obsidian/plugins/reading-progress-bookmarks/`。
2. 复制以下三个运行文件：
   - `main.js`
   - `manifest.json`
   - `styles.css`
3. 重新加载 Obsidian。
4. 打开“设置 → 社区插件”，启用 `Reading Progress and Bookmarks`。

## 手动更新

1. 在源码目录执行测试、类型检查和生产构建。
2. 备份目标 Vault 中现有的 `data.json`。
3. 用新版本覆盖 `main.js`、`manifest.json` 和 `styles.css`，保留 `data.json`。
4. 在 Obsidian 中关闭再启用插件，或重新加载 Obsidian。
5. 打开一篇 Markdown 和一个 PDF，检查状态栏、恢复位置和书签。

## 兼容性与限制

- 仅支持 Obsidian 桌面端；manifest 允许 macOS、Windows 和 Linux，当前只在 macOS 完成验证。
- 尚未完成弹出窗口场景的兼容性测试。
- Markdown 使用 Obsidian 的 `MarkdownView`、编辑器滚动 API 和渲染 section 信息。
- Obsidian 公开 Plugin API 没有导出 PDF View。本插件通过内置 PDF.js 的 `.pdf-viewer-container` 和 `.page[data-page-number]` 读取页面几何。
- Obsidian 或 PDF++ 更新内部 DOM 后，PDF 页码、恢复或黄色标记可能失效；Markdown 功能不依赖这些 PDF 选择器。
- PDF 页码按当前视口顶部附近的页面计算。双页布局、极端缩放或页面间距变化可能让状态栏页码与工具栏页码短暂相差一页。
- 标题、块引用和 PDF 页码深链接依赖 Obsidian 在 view state 中保留目标信息；插件检测到导航目标时不会用历史位置覆盖它。

## 上游参考

社区插件调研与许可证记录见 [UPSTREAM.md](https://github.com/IronUnicorn66/reading-progress-bookmarks/blob/main/UPSTREAM.md)。当前实现只参考设计思路，没有复制上游代码。
