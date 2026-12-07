# 改动记录与文件行数统计（Phase 74）

## 1. `myvibe` 知识库同步
- 新增笔记 `prefs/async-loading-skeleton-ux`（`D:\myvibe-data\notes\prefs\async-loading-skeleton-ux\NOTE.md`）。
- 更新画像规则 `rule-b0bb41cb`（`domain:ui`：首屏、异步加载与切换进行中通道等高骨架屏与防空白假死规范）。

## 2. 代码改动（含实测行数，均 < 700 行）
- `packages/contracts/src/search.ts` (128 lines) & `apps/web/src/api/search.ts` (165 lines)：`KeywordSearchPlan` 补充 `keywords?: string[]`；`KeywordSearchMethod` 补充具名来源 `sources?: Array<{ label: string; url: string }>`（向后兼容旧记录 `sourceUrls`）。
- `apps/server/src/services/search/planner.ts` (342 lines)：新增 `splitSearchKeywords`、`expandTokenSynonyms`、`stripMetaFiller`；禁止向 X/攻略注入「海外/最新/动态」占位词，精准保留空格分隔词并同步双语查询。
- `apps/server/src/services/search/channels.ts` (568 lines)：GitHub 移除 `&sort=stars` 改用相关度排序（单词限 `in:name,description,topics`）；HN 增加近 180 天 `created_at_i` 过滤。
- `apps/server/src/services/search/service.ts` (360 lines)：导出 `countKeywordMatches` 与带关键词覆盖度加权的 `dedupeAndSort`。
- `apps/server/src/services/search/synthesizer.ts` (270 lines)：`MAX_METHODS = 5`、`MAX_SOURCES_PER_METHOD = 3`、`formatMethodSourceLabel` 具名来源、控量采样本（防止泛代码库淹没 X 与国内新闻）及精简高质量 Prompt。
- `apps/web/src/components/ContextMenu.vue` (123 lines)：抽离通用桌面风格右键气泡弹窗组件（Teleport + 视口边界防溢出 + Esc/点击/滚动自动收起）。
- `apps/web/src/components/SessionList.vue` (284 lines)：移除重复内联菜单与全局监听，复用 `ContextMenu.vue`。
- `apps/web/src/views/collect/composables/useKeywordSearch.ts` (386 lines)：维护 `runningChannels`、`loadingHistoryDetail`、`summaryCollapsed` 与 `activeChannelsForScope`。
- `apps/web/src/views/collect/components/KeywordSearchPanel.vue` (559 lines) & `apps/web/src/views/collect/components/keyword-search.css` (169 lines)：接入 5 行列表骨架屏、摘要卡片骨架屏、Tab 脉冲加载 dot、切词徽标、具名来源链接、可折叠精简提炼卡片及历史记录右键菜单（复制记录 ID / 删除记录）。
- `apps/server/tests/keyword-search.test.ts` (211 lines)：新增切词、无占位词检查、具名 `sources` 与多词覆盖排名单测（共 7 项）。
