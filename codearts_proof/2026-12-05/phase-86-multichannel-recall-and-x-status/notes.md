# Phase 86 工程实施笔记

- 开始时间：2026-12-05 20:03
- 完成时间：2026-12-05 20:09

## 改动清单与原因
1. **X 搜索风控受限识别与如实诊断**
   - [x-capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/hot/x-capture.ts)（689 行）：在 GraphQL 响应监听中识别 `status >= 400 && /SearchTimeline/` 为搜索受限状态（`sourceSearchRestricted = true`），并在全受限搜索号均返回 0 条候选时由调度器给出明确 `failed` 诊断而非误报 `未匹配到相关推文`。
   - [x-scheduler.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/credentials/x-scheduler.ts)（297 行）：在 `diagnoseUnavailable` 中补齐“全部候选账号处于 `searchStatus === 'restricted'`”的提示分支。
2. **修复 LLM 检索规划全词 `AND` 拼接问题**
   - [planner.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/planner.ts)（485 行）：更新 `QUERY_PLAN_PROMPT` 严禁将 5+ 个中英同义词直接空格串联；新增 `compactShortEnQuery` 将 `githubQuery` / `hnQuery` 收紧至 2~3 个高区分度英文核心词（如 `"Gemini student"`），新增 `sanitizeXQuery` 拦截扁平多词 `AND` 式并自动回退为分组 `OR` 式。
3. **拆出 GitHub / HN 通道并支持短时段回退**
   - 新增 [dev-channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/dev-channels.ts)（243 行），由 [channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/channels.ts)（496 行）统一导出；`runGithubChannel` 与 `runHnChannel` 在 `24h` / `7d` 上游严格过滤返回 0 条时自动回查不限时间窗的高星仓库 / 历史高赞讨论，不再因为短时间锁死而归零。
4. **放宽 Reddit 联网兜底超时与查询词**
   - [web-channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/web-channels.ts)（400 行）：`runRedditChannel` 在直连 `403` 后改用精简查询 `reddit <核心词>` 走网关联网（超时放宽至 42s），并在失败/空结果时准确区分报错提示。
5. **单元测试补齐**
   - [keyword-search.test.ts](file:///d:/goodnews/goodnews_ts/apps/server/tests/keyword-search.test.ts)：验证 `compactShortEnQuery`、`sanitizeXQuery` 及 `planKeywordSearch` 在 LLM 输出 9 词长串时的自动收敛纠偏。
