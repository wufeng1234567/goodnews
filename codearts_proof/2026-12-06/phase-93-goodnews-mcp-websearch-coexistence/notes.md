# Phase 93 - 开发与排错记录

## 1. 变更文件清单

1. **宿主规则与技能（消除排他阻断）**
   - `C:\Users\liu\.gemini\config\plugins\goodnews\rules\AGENTS.md`：新增 `Dual-Engine Coexistence (NEVER Block Host WebSearch)` 条款，明确 GoodNews 不替代、不阻断宿主自带 `search_web` / `web_search`。
   - `d:\goodnews\goodnews_ts\apps\mcp\skill\SKILL.md`（仓库源）、`C:\Users\liu\.gemini\config\plugins\goodnews\skills\goodnews-intel\SKILL.md`（Antigravity 同步）、`C:\Users\liu\.dsh\skills\goodnews-intel\SKILL.md`（DeepSeek Harness 同步）：新增「0. 双引擎协同原则（绝不阻断宿主自带 WebSearch）」，定义宿主快定位与 GoodNews 底座/深读/沉淀的分工及 URL 联动回流方式。
2. **MCP 工具与方法论 Prompt**
   - `d:\goodnews\goodnews_ts\apps\mcp\src\tools.ts`：更新 `goodnews_search` 工具描述，注明其定位为「底座采集，不替代也不阻断宿主自带 `web_search`/`search_web`」。
   - `d:\goodnews\goodnews_ts\apps\mcp\src\prompts.ts`：移除 `analyze_deals_and_risks`、`fact_check_claim`、`product_reputation_audit` 中「完全基于 GoodNews」的排他措辞，改为支持与宿主 WebSearch 并行交叉推理。
3. **服务端检索词清洗**
   - `d:\goodnews\goodnews_ts\apps\server\src\services\search\planner.ts`：在 `SHORT_QUERY_STOPWORDS` 中补充 `github`、`git`、`hn`、`hackernews`、`reddit`、`twitter`、`repo`、`project`，防止用户提问包含平台名时被当作仓库过滤词导致精准项目漏召回。

## 2. 踩坑与处理

- **编辑 `planner.ts` 触发开发后端热重启**：首次调用 `goodnews_log_feedback` 时恰逢 `tsx watch` 重启，出现一次 `fetch failed`；待构建完成后重试调用立即成功落库（ID: `a6aa86bd-3542-4eb0-b511-58b4600bf285`）。
- **隐私脱敏**：所有日志与反馈记录均未写入任何个人 X 账号、邮箱或 Cookie。
