# 上游参考与许可证记录

调研日期：2026-07-25

本插件为独立实现。下列项目用于比较交互、恢复时机和 Obsidian 私有 API 的隔离方式；没有复制上游代码、样式、资源或测试。

## Last Position

- 项目：[Saktawdi/obsidian-last-position](https://github.com/Saktawdi/obsidian-last-position)
- 许可证：MIT
- 参考内容：工作区 leaf 的位置恢复、书签交互、恢复重试、用户滚动取消旧恢复任务。
- 本地实现：`src/workspace-coordinator.ts` 统一管理 leaf 生命周期；快速书签保持每文件一个，不采用上游的多命名书签模型。
- 代码复用：未复制上游代码。

## Reading Progress Desktop

- 项目：[qian-shen/obsidian-reading-progress-desktop](https://github.com/qian-shen/obsidian-reading-progress-desktop)
- 许可证：MIT
- 参考内容：桌面端状态栏进度提示、不同 view type 的适配边界。
- 本地实现：`src/status-bar.ts` 和 `src/status-format.ts` 使用纯文本状态，不加入顶部进度条、全屏按钮或视图类型指示器。
- 代码复用：未复制上游代码。

## Remember Cursor Position

- 项目：[dy-sh/obsidian-remember-cursor-position](https://github.com/dy-sh/obsidian-remember-cursor-position)
- 许可证：MIT
- 参考内容：滚动保存时机、持久化、标题链接目标优先于历史位置。
- 本地实现：`src/store.ts` 使用 `1500 ms` debounce；`src/workspace-policy.ts` 识别标题、块引用和 PDF 页码导航。
- 代码复用：未复制上游代码。

## PDF++

- 项目：[RyotaUshio/obsidian-pdf-plus](https://github.com/RyotaUshio/obsidian-pdf-plus)
- 许可证：MIT
- 参考内容：PDF 功能与 Obsidian 私有 API 的兼容风险、同一 PDF 标签页复用、PDF.js 生命周期。
- 本地实现：PDF DOM 访问集中在 `src/adapters/pdf.ts`；恢复会话由 `src/workspace-coordinator.ts` 有界管理，未调用 PDF++ 的内部 API。
- 代码复用：未复制上游代码。

## 归属说明

MIT 许可证允许研究、修改和再分发。由于当前版本没有复制上述项目的具体代码，本仓库无需嵌入其许可证全文或逐段版权头；项目名称、仓库地址、许可证和参考范围保留在本文件中，便于后续审计。

如果未来复制或改写上游代码，应在本文件追加：

- 上游文件 URL；
- 对应 commit hash；
- 许可证和版权声明；
- 本地落点；
- 修改说明。
