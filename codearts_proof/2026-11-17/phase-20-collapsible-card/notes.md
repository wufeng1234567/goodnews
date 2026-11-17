# Phase 20 过程记录

时间：2026-11-17

## 改动文件

- `apps/web/src/components/CollapsibleCard.vue`（新增）
  - 吸顶头部、标题/副标题、actions 插槽、收起/展开按钮、`v-show` 内容。

- `apps/web/src/views/chat/components/BlockRenderer.vue`
  - 引入 `CollapsibleCard`。
  - `comment_table`：标题“评论采集结果”，副标题“共 N 条”，操作按钮放入 actions。
  - `hot_list`：标题“热点 · 关键词”。
  - `evaluation_card`：标题“信息质量评价”，副标题为事实状态，操作按钮放入 actions。
  - `export_card`：标题“导出任务”，副标题为状态。
  - `source_list`：标题 + “共 N 条”。
  - 移除各卡片原有的 `.block__head` 结构。

## 说明

- 原有 `.block__card`、`.block__head` 样式保留但不再使用，后续可清理。
- 纯文本 answer、错误、进度状态不折叠。