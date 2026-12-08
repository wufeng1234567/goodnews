# Phase 106 代码修改笔记

- **修改文件**：[CommentThreadInsightsSection.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/components/CommentThreadInsightsSection.vue)（总计 `227` 行，远低于 ESLint 700 行上限）。
- **关键改动点**：
  1. `expandedMap` 按 `rootId` 独立维护卡片展开态，并在 `props.threadDebates` 切换时自动重置，避免跨结果串状态；
  2. 新增 `isLongText`、`hasOverflowContent`、`formatCardText`、`isExpanded`、`toggleExpand`，折叠态压缩连续换行符以免纯空行占高度；
  3. 样式将 `.cti-cards` 从 Grid 等高行布局重构为 `columns: 280px 3` 自适应瀑布流，`.cti-reply` 同步改为 `align-items: flex-start` 避免多行截断与徽标基线错位，`.cti-root.is-clamped` / `.cti-reply__text.is-clamped` 分别限 4 行 / 3 行展示。
