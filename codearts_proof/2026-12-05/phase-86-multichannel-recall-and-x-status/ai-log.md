# Phase 86 AI 交互摘要

- 通过查询历史搜索记录 `54dff3ce-04c0-449c-ac30-15569057f4db`、脱敏核查本地 `x_accounts` 表状态及逐通道实测上游接口，定位到“仅 AI 联网出结果、X/Reddit/GitHub/HN 全为 0”的 4 个原因：
  1. 已登录 X 测试账号处于搜索风控受限态（`search_status=restricted`），且 X 抓取循环提前丢弃了 `SearchTimeline` 4xx 错误，未能明确提示账号搜索受限；
  2. `planner.ts` 生成了 9 词全 `AND` 的超长英文检索式，致使 GitHub 与 HN Algolia 返回 0 命中；
  3. `runGithubChannel` / `runHnChannel` 在 `24h` 模式下直接在 API 参数锁死近 1 天，未在 0 命中时放宽回查常青高赞项目与讨论；
  4. `runRedditChannel` 在直连 `HTTP 403` 后的联网兜底超时设得过紧（24s），在网关返回前（约 26.5s）被提前中止。
- 已设计并实施针对性修复：明确透出 X 搜索受限诊断、收紧 `githubQuery`/`hnQuery` 至 2~3 核心词并拦截扁平多词 `AND` 式、拆分 `dev-channels.ts` 实现短时段 0 命中自动回查高赞工具/讨论、将 Reddit 联网兜底超时放宽至 42s。
