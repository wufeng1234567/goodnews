# Phase 20 AI 交互记录

时间：2026-11-17

## 组件设计

新增 `apps/web/src/components/CollapsibleCard.vue`：

- Props：`title`、`subtitle?`、`defaultOpen?`。
- 头部：标题 + 副标题 + `actions` 插槽 + 收起/展开按钮。
- `position: sticky; top: 0; z-index: 8`：在 `.chat-messages` 滚动容器内吸顶。
- 头部背景使用 `color-mix` + `backdrop-filter: blur(10px)`，滚动时内容不会透出。
- 内容使用 `v-show`，折叠时保留 DOM，避免重新渲染表格/列表。
- 展开/收起按钮带 chevron 旋转，文案在“收起/展开”间切换。
- 点击整行头部也可切换。

## 应用范围

`BlockRenderer.vue` 中 5 类卡片全部替换：

1. `comment_table`（评论采集结果）
2. `hot_list`（热点）
3. `evaluation_card`（信息质量评价）
4. `export_card`（导出任务）
5. `source_list`（来源列表）

操作按钮放入 `actions` 插槽，并使用 `@click.stop` 避免误触折叠。

## 取舍

- 不用 `overflow: hidden`，否则会破坏 sticky。
- 折叠用 `v-show` 而非 `v-if`，避免表格/列表重复渲染。
- 纯文本 answer、error、progress 不折叠，避免多余交互。