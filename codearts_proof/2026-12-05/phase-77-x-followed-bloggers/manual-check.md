# Phase 77 验证记录

## 离线验证（最终代码改动后执行）
- ESLint 检查（全量 Phase 76-77 改动与新增文件）：`0 error, 0 warning`，所有源码文件行数 `<= 697`（均满足 `< 700` 约束）。
- 类型检查 `pnpm typecheck`：退出码 `0`（`contracts`、`server` + 测试、`web` `vue-tsc` 全通过）。
- 全量测试 `pnpm test` (`vitest run`)：
  - `Test Files  45 passed (45)`
  - `Tests       318 passed (318)`（0 失败，0 跳过）
  - 含新增 `apps/server/tests/x-bloggers.test.ts`（5 条用例：`parseBloggerInput`、`parseXFollowingUsers`、`parseXBloggerTweets` 5 类推文分类、`UserOriginalsTimeline` + 错误提取、`@zhuxufng154415` 种子防复活、帖子与摘要历史 CRUD）。
- 生产构建 `pnpm build`：退出码 `0`（`vite v6.4.6` 171 modules，4.25s）。

## 本机运行态端到端验证（`127.0.0.1:18610`，已脱敏）
1. `GET /api/v1/x/bloggers`：
   - 返回首次预置种子 `handle=zhuxufng154415`、`displayName=BanXian`、`groupName=AI 羊毛`。
2. `POST /api/v1/x/bloggers/capture/stream`（`mode: 'tracked'`, `timeRange: '30d'`, `handles: ['zhuxufng154415']`, `useLlm: true`）：
   - 第一段检测到当前测试号 `SearchTimeline` 接口被 X 限制（返回 `InvalidArgument: ProductDisabled (TopTabSrpDenySuspendedUsers)` 警示）；
   - 自动触发主页直抓补抓（`batchId: fallback-1`, `UserOriginalsTimeline`），**成功抓回 `@zhuxufng154415`（BanXian）最新 24 条真实推文**（含 2026-12-05 当日发布 `GPT Pro100 出现 2 折优惠` 等内容）；
   - 自动调用 Flash 模型完成汇总：生成 `digest`（`highlights: 3`）并给出清晰风险与羊毛提炼摘要。
3. `POST /api/v1/x/bloggers/sync-following`：
   - 使用当前默认账号执行关注列表同步请求正常返回（该测试账号当前无公开关注人时返回 `users=0` 并附带友好提示）。
