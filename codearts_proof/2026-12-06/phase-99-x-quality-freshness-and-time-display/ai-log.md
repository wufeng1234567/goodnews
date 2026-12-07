# Phase 99 - AI 交互摘要

针对 Phase 98 X 渠道质量审查暴露的 4 项代码级问题及用户新增的「MCP 数据与 Agent 输出新闻必带发布时间」要求，完成端到端改造与真机 Stdio MCP 复测：

1. **打通库内两座 X 数据孤岛**：`x-channel-fallback.ts` 联合检索 `x_blogger_posts.quoted_text` 与 `global_hot_items (platform='x', triage_status='kept')`；真机复测中 `Antigravity` 召回从 `0` 升至 `6` 条，`OpenAI Anthropic cryptography RSA` 从 `3` 升至 `9` 条（命中 `@WatcherGuru`、`@Polymarket`、`@oran_ge` 等）。
2. **收紧核心实体硬锚点**：在 `planner.ts` 将 `ultra`/`builders`/`申请`/`试用`/`2折`/`0刀` 等补充进 `GENERIC_MODIFIERS`，并在 `x-channel-fallback.ts` 对多核心词查询优先保留命中 `>=2` 核心词的结果；`Grok for Builders Ultra` 无关噪声从 `6/7` 降至 `0`。
3. **补搜容错与刷新计数修复**：查明 `fetch failed` 系本地 `127.0.0.1:3425` 网关未启动所致，为 Stage 2B/2C 增加 `htmlEnginesProvider` 公开网页降级与可读提示；同时修复 `apps/mcp/src/client.ts` `streamCapture` 计数解析，实测 `goodnews_x_refresh` 正确返回 `totalItems: 19, newCount: 1`。
4. **热榜时间衰减**：在 `global-service.ts` 新增 `decayGlobalHotScore`，对超 3d/7d/14d/30d 历史热榜阶梯降分，实测 `2026-09-09` 旧推文已跌出前 10。
5. **MCP 可读时间字段 + 双宿主强约束**：在 `apps/mcp/src/formatters.ts` 与 `tools.ts` 中为所有检索/推文/热榜/深读输出统一附带 `serverTime`、`publishedTime`（北京时间 `YYYY-MM-DD HH:mm` 或 `时间未知`）与 `age`（相对时长），并在 MCP Prompts、仓库与双宿主 `SKILL.md` 及 Antigravity 插件 `AGENTS.md` 强制规定「每条输出的新闻/推文必须标注发布时间」。
