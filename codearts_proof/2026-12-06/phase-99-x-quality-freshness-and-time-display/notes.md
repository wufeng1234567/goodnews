# Phase 99 - 代码修改与排错笔记

## 变更文件清单

1. `d:\goodnews\goodnews_ts\apps\server\src\services\search\planner.ts`
   - 扩充 `GENERIC_MODIFIERS`（加入 `ultra`/`max`/`builders`/`builder`/`for`/`apply`/`trial`/`fix`/`2折`/`0刀`/`0元`/`申请`/`试用`/`解决`/`验证`/`声明`/`方法`/`最新`），避免泛词被误判为核心实体。
2. `d:\goodnews\goodnews_ts\apps\server\src\services\search\x-channel-fallback.ts` & `d:\goodnews\goodnews_ts\apps\server\src\services\search\service.ts`
   - `queryLocalBloggerPool` 纳入 `x_blogger_posts.quoted_text` 并联合查询 `global_hot_items(platform='x', triage_status='kept')`；强化多核心实体词过滤与排序。
   - Stage 2B/2C 新增 `htmlEnginesProvider` 免 Key 公开网页补搜降级，并将 `127.0.0.1:3425` 离线报错转为清晰提示。
   - `service.ts` 状态文案补充 `全球热榜` 来源标识。
3. `d:\goodnews\goodnews_ts\apps\server\src\services\hot\global-service.ts`
   - 新增并导出 `decayGlobalHotScore`，`listItems(sort='score')` 实时叠加时间衰减重排。
4. `d:\goodnews\goodnews_ts\apps\mcp\src\client.ts`
   - 修复 `streamCapture` 读取 `done.result.fetchedCount` / `posts` / `newCount` 及 `batches` 求和，解决 `goodnews_x_refresh` 返回 `totalItems: 0` 的问题。
5. `d:\goodnews\goodnews_ts\apps\mcp\src\formatters.ts` & `d:\goodnews\goodnews_ts\apps\mcp\src\tools.ts`
   - 新增 `formatLocalTime`、`formatRelativeAge`、`formatPublishedTimeFields`、`currentServerTime`，为所有新闻/推文/热榜/深读返回补充 `serverTime`、`publishedTime`、`age`（及 `metricsUpdatedTime`），并在工具描述中明确要求展示发布时间。
6. `d:\goodnews\goodnews_ts\apps\mcp\src\prompts.ts`、`d:\goodnews\goodnews_ts\apps\mcp\skill\SKILL.md`、`C:\Users\liu\.gemini\config\plugins\goodnews\skills\goodnews-intel\SKILL.md`、`C:\Users\liu\.dsh\skills\goodnews-intel\SKILL.md`、`C:\Users\liu\.gemini\config\plugins\goodnews\rules\AGENTS.md`
   - 同步加入「展示与时间标注硬规范（输出新闻必带时间）」。
7. `d:\goodnews\goodnews_ts\apps\server\tests\x-public.test.ts` & `d:\goodnews\goodnews_ts\apps\mcp\tests\mcp-server.test.ts`
   - 补充 Phase 99 联合检索、核心实体锚定、网关降级、热榜时间衰减与时间格式化单元测试。

## 排错记录

- `pnpm typecheck` 提示 `htmlFallbackSearchFn` 需传 `config: resolvedModelConfig ?? null`，已补齐。
- 新增单测中 `global_hot_items.triage_method` 约束为 `'rule_only' | 'flash_llm'`，将测试夹具 `'rule'` 修正为 `'rule_only'` 后全数通过。
