# 工程变更记录（Phase 79）

- 完成时间：2026-12-05

## 修改与新增文件清单

### 共享契约
- `packages/contracts/src/search.ts`：新增 `KeywordSearchFocusPreset`，`KeywordSearchReport` 支持记录 `focusPreset` 与 `customPrompt`。
- `packages/contracts/src/x-bloggers.ts`：新增 `XBloggerDigestPreset`，`XBloggerDigestView` 支持记录 `digestPreset`。

### 后端预设提示词注入与对话工具接入
- `apps/server/src/services/search/synthesizer.ts`、`service.ts`、`tool.ts`、`apps/server/src/api/routes/search.ts`：在 `synthesizeKeywordSearch` 中按 `focusPreset`（`auto` / `deals` / `pitfalls` / `alternatives` / `tech_updates`）与清理后的 `customPrompt` 构建定向英文系统指令，全网搜与历史详情透传存储。
- `apps/server/src/services/x-bloggers/summarizer.ts`、`service.ts`、`apps/server/src/api/routes/x-bloggers.ts`：在 `summarizeBloggerPosts` 注入 `digestPreset`（`auto` / `deals` / `releases` / `pitfalls`）与 `customPrompt` 指令并回传至前端展示。
- `apps/server/src/services/x-bloggers/tool.ts`（新增）：实现 `x_bloggers_digest` 对话工具，支持缓存不足时触发无头抓取，失败且有本地缓存时优雅降级生成摘要，返回 `blogger_digest` 卡片块。
- `apps/server/src/agent/events.ts`、`tools.ts`、`planner.ts`、`runtime.ts`、`services/llm/prompts/agent.ts`、`app.ts`：注册 `x_bloggers_digest` 工具、规则路由匹配「关注博主/重点博主/我的关注流」及更新英文系统 Prompt（保持 `runtime.ts` 为 683 行 `< 700`）。

### 前端场景模板、导出与快捷指令菜单
- `apps/web/src/api/search.ts`、`apps/web/src/views/collect/composables/keyword-search-presets.ts`（新增）、`apps/web/src/views/collect/composables/useKeywordSearch.ts`、`apps/web/src/views/collect/components/KeywordSearchPanel.vue`：实现 4 类实用场景模板一键套用与 `focusPreset` / `customPrompt` 本地持久化。
- `apps/web/src/api/x-bloggers.ts`、`apps/web/src/views/collect/composables/useXBloggers.ts`、`apps/web/src/views/collect/components/XBloggerPanel.vue`、`apps/web/src/views/collect/components/x-blogger.css`：新增持久化 `digestPreset` 下拉选择、推文筛选结果 `导出 CSV` 与单条推文一键 `复制`。
- `apps/web/src/types/agent.ts`、`apps/web/src/views/chat/components/XBloggerDigestBlock.vue`（新增）、`apps/web/src/views/chat/components/BlockRenderer.vue`、`apps/web/src/views/chat/index.vue`：渲染博主汇总卡片、升级开屏 4 大实用场景指令并在输入框旁提供「常用指令」浮层。

### 测试与快照
- `apps/server/tests/keyword-search.test.ts`：验证 `focusPreset: 'pitfalls'` 与 `customPrompt` 指令生效。
- `apps/server/tests/x-bloggers.test.ts`：验证 `digestPreset` 提示词注入、`executeXBloggersTool` 及 `planSteps` 博主动态路由。
- `apps/server/tests/__snapshots__/prompts.test.ts.snap`：同步 `agent.system` 新增英文工具规则快照，确保 `prompts.test.ts` 英文纯度检测全部通过。
