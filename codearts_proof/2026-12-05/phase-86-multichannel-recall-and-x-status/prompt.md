# Phase 86 Prompt 记录

- 时间：2026-12-05 19:58
- 用户原始指令：
  > 54dff3ce-04c0-449c-ac30-15569057f4db
  > 搜索结果 x等平台都没有信息 只有AI联网有 什么情况

## 排查定位结果
1. **X 平台**：本地账号池中已登录账号在 X 侧均处于 `search_status = 'restricted'`（风控限制搜索），且 `x-capture.ts` 在 GraphQL 返回 `>= 400` 时直接 `return`，未识别出 `SearchTimeline` 受限状态，对外误报为 `未匹配到相关推文`。
2. **GitHub 与 Hacker News**：`QUERY_PLAN_PROMPT` 把 9 个同义词全部用空格串成 `AND` 长句（`Gemini student plan free Google AI Pro region restriction`），同时 `24h` 上游参数直接加 `pushed:>=` 与 `created_at_i>` 导致上游返回 0 条。
3. **Reddit**：`www.reddit.com/search.json` 在当前代理出口返回 `HTTP 403`，联网兜底 `24s` 超时过短（实际约 `26.5s` 返回）。
4. **中文攻略 / 国内新闻**：请求范围选了 `overseas`（仅海外），对应渠道按范围隔离策略自动跳过。
