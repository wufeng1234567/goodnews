# Phase 93 - AI 交互摘要

## 1. 调研结论：GitHub 热门 Free Claude 项目（双通道实测）

通过 **GoodNews MCP** 与 **宿主原生 `search_web`** 并行检索，定位到两类不同维度的热门开源项目：

1. **核心目标（免费跑 Claude Code / 多模型代理）** — 由宿主 `search_web` 秒级精准定位：
   - **`Alishahryar1/free-claude-code`** 与 **`codeaashu/free-claude-code`**：轻量代理层，将 Claude Code 的 Anthropic API 请求路由至 NVIDIA NIM 免费层、OpenRouter 免费模型或本地 LM Studio / `llama.cpp`，实现零付费 API Key 运行 Claude Code CLI。
   - **`decolua/9router`**：面向 Claude Code、Cursor、Cline 的通用智能路由，支持多免费/低价模型自动降级与省 Token 调度。
2. **周边生态高热项目** — 由 GoodNews `goodnews_search`（GitHub / HN / 国内新闻）与 `search_web` 共同补充：
   - **`pierridotite/mobile-agent-testers`**（GitHub 3632 stars，在 GitHub 免费 runner 上并行跑 20 个 Claude Code 移动端测试代理）、**`777genius/agent-teams-ai`**（2615 stars）、**`obra/superpowers`**、**`anthropics/skills`**、**`thedotmack/claude-mem`**。

## 2. 诊断结论：为何 GoodNews 会「阻断」LLM 自身的网页搜索能力？

经检查插件规则、Skill、MCP 工具描述与 Prompt 模板，确认存在 3 层排他性引导：
1. **插件全局规则 (`rules/AGENTS.md`)**：规定「每当调研外部资讯即加载 `goodnews-intel` 并按 1→2 步调 GoodNews 工具」，未声明可与宿主自带 `search_web` / `web_search` 并行使用，导致遵从规则的宿主模型主动放弃自身联网检索。
2. **Skill 规范 (`goodnews-intel/SKILL.md`)**：将 GoodNews 描述为唯一取证链路，未区分「宿主快定位」与「GoodNews 情报底座」的协同边界。
3. **MCP Prompt 模板 (`apps/mcp/src/prompts.ts`)**：包含「完全基于 GoodNews 原始证据推理」等排他表述，直接抑制了宿主模型调用自身联网工具。
4. **检索对比验证的真实缺口**：检索 `free claude github` 时，GoodNews 将 `github` 一并送入 GitHub Repositories API 且未按星标/仓库名精确加权，返回了 `wasp-lang/open-saas` 等泛匹配项目，而宿主 `search_web` 2 秒内即命中 `free-claude-code`；此外 Reddit 403 与 `indexProvider: 'none'` 仍限制了部分海外直连覆盖。

## 3. 落地修复与双引擎协同方案

- **解除排他阻断**：同步更新 Antigravity 插件 `AGENTS.md`、双宿主 `goodnews-intel/SKILL.md`、`apps/mcp/src/tools.ts` 与 `apps/mcp/src/prompts.ts`，确立「**宿主 WebSearch 快定位 + GoodNews 底座/免登录 X 深读/热榜/沉淀**」并行协同原则。
- **修复 GitHub 检索词污染**：在 `apps/server/src/services/search/planner.ts` 的 `SHORT_QUERY_STOPWORDS` 过滤 `github`、`git`、`hn`、`reddit`、`twitter`、`repo`、`project` 等来源元词。
- **写入自迭代遥测**：通过 `goodnews_log_feedback` 落库反馈条目 `a6aa86bd-3542-4eb0-b511-58b4600bf285`（`qualityScore: 3`）。
