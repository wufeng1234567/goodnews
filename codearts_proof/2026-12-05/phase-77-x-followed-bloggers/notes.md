# Phase 77 工程实施记录

## 改动清单
- 协议与迁移：
  - `packages/contracts/src/x-bloggers.ts`（145 行）
  - `apps/server/src/infra/db/migrations.ts`（v16 `x_followed_bloggers`：`x_bloggers`、`x_blogger_posts`、`x_blogger_digests`）
- 后端解析、抓取与摘要：
  - `apps/server/src/services/hot/x-parser.ts`（614 行，扩展 `parseXFollowingUsers`、`parseXBloggerTweets` 含 `UserOriginalsTimeline`、`extractXGraphqlErrorMessage`）
  - `apps/server/src/services/x-bloggers/capture-shared.ts`（80 行）、`capture-following.ts`（419 行）、`capture.ts`（483 行）
  - `apps/server/src/services/x-bloggers/store.ts`（697 行，`parseBloggerInput`、博主/推文/摘要持久化与防复活种子）
  - `apps/server/src/services/x-bloggers/summarizer.ts`（289 行，Flash 主题聚合摘要 + 并行中文短评）
  - `apps/server/src/services/x-bloggers/service.ts`（326 行）
  - `apps/server/src/api/routes/x-bloggers.ts`（222 行，CRUD、同步、SSE 流式抓取、手动汇总与历史接口）
- 前端界面：
  - `apps/web/src/api/x-bloggers.ts`（283 行）
  - `apps/web/src/views/collect/composables/useXBloggers.ts`（482 行）
  - `apps/web/src/views/collect/components/XBloggerManagerModal.vue`（422 行）、`XBloggerPanel.vue`（460 行）、`x-blogger.css`（150 行）
  - `apps/web/src/views/collect/index.vue`（641 行，新增 `关注博主` Tab）
  - `apps/web/src/views/collect/components/KeywordSearchPanel.vue`（630 行）、`keyword-search.css`、`GlobalHotPanel.vue`（528 行，新增一键 `+ 追踪`）
- 测试：
  - `apps/server/tests/x-bloggers.test.ts`（513 行，5 条用例：覆盖 `parseBloggerInput`、GraphQL 关注列表、`HomeLatestTimeline` 5 类推文解析、`UserOriginalsTimeline` 置顶推文解析、错误检测、`@zhuxufng154415` 种子与删空防复活、帖子与摘要历史接口）

## 踩坑与修复
1. `readPostSse` 实际为 3 参数签名 `(path, body, handlers)`，`api/x-bloggers.ts` 初稿误传了 4 个参数，已修正为 `{ onEvent, signal, errorMessage }`。
2. `capture.ts`（902 行）与 `service.ts`（944 行）初始超过 700 行 ESLint 上限，已分别拆出 `capture-shared.ts`、`capture-following.ts` 与 `store.ts`。
3. `LlmClient` 的非流式方法是 `complete(messages, signal)` 而非 `completeText`，`summarizer.ts` 已调整并配合 `extractJson` 解析。
4. `parseBloggerInput` 剥离 URL 路径后保留了 `/status/123456` 误当作昵称候选，修正正则匹配 `\S*` 消耗整条 URL。
5. **实机 GraphQL 抓包关键发现**：2026 X 博主个人主页默认请求的是 `UserOriginalsTimeline`（`data.user.result.timeline.timeline`）而非 `UserTweets`，且部分账号对 `SearchTimeline` 会被服务端返回 `ProductDisabled (DenySuspendedUsers)`。在 `x-parser.ts` 补齐 `UserOriginalsTimeline` 并在 `capture.ts` 检测搜索受限后放宽主页兜底至最多 10 位博主后，实机成功抓取 `@zhuxufng154415` 最新 24 条推文并生成摘要。
