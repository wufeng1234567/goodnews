# AI 交互摘要（2026-11-17）

## 第 1 轮：需求接收

用户提出四件事：提示词管理（全英文 + 语言跟随）、信息分析体现 web search API、专家审查、划分完整流程，并要求「给一套方案仔细探索」。判断本轮首交付物是**方案 + 现状调研**。

## 第 2 轮：现状调研（只读子代理 + 本人复核）

| 提问 | 结论 |
|---|---|
| 信息分析是什么形态？ | 固定线性流水线，`DiagnosisService.diagnose()` 一个函数走完 13 步 |
| 系统提示词在哪？ | 3 处硬编码：`agent/runtime.ts:30`、`diagnosis/parser.ts:20`、`diagnosis/points.ts:35`，全中文，无目录/版本/变量 |
| 有没有 web search？ | 有：`diagnosis/search.ts`（搜狗/Bing/DDG HTML）、`deepseek-search.ts`（官方 `/v1/tools/search`） |
| 有没有专家审查？ | 代码层 0 实现 |
| Agent 怎么选工具？ | `planSteps()` 正则匹配，工具 description 不进上下文 |
| 搜索缓存？ | `search_cache` 表 + `getCache/setCache` 已建但无调用方 |

## 第 3 轮：方案输出

给出六段式方案（Prompt 管理 → 7 阶段流程 → Search 抽象 → 专家审查 → Agent 接入 → 前端），配套 P0–P5 计划。用户选择 **P0 + P1**。

## 第 4 轮：P0 网关探测（关键发现）

写临时探针脚本（跑完已删除，未提交），读 `.env` 但**不打印 Key**，只输出配置来源与长度。实测结果：

- `baseUrl = https://api.deepseek.com`，`model = deepseek-flash`，provider = `deepseek`，Key 为 `sk-` 前缀、长度 35。
- `GET /models` → HTTP 200，返回 `["deepseek-flash","deepseek-v4-pro"]`。
- `POST /chat/completions` 带 `tools` + `tool_choice: auto` → HTTP 200，`finish_reason = tool_calls`，正确返回 `add(2,2)` 的 tool_call。**function calling 可用。**
- `POST /tools/search`（query=中国新能源汽车产量，count=3）→ HTTP 200，返回 3 条真实结果。**官方 web search 端点可用。**

结论修正了此前的保守假设（原记录标「工具调用未探测」），P3 可以放心做 function calling 与官方 search 双路线。

## 第 5 轮：P1 执行

1. 新建 `apps/server/src/services/llm/prompts/`：`language-rule.ts`、`agent.ts`、`diagnosis-parse.ts`、`diagnosis-summary.ts`、`index.ts`。
2. 三处硬编码全部改为 `getPrompt(id).body` 引用；`points.ts` 的 user 消息模板标签也改为英文（`User question:` / `Sources:`）。
3. 修 `db.test.ts` 既有失败：断言从写死 `[1,2]` 改为「非空 + 升序 + 二次为空」，以后新增迁移不会再失败。
4. 新增 `tests/prompts.test.ts` 8 个用例：全英文校验（含全角标点）、版本格式、语言段落、JSON 输出约束、模板变量渲染与缺变量报错、快照、未知 id 报错。
5. 补一个语言跟随缺口：无 Key / 模型失败时的固定兜底话术原本只有中文，改为 `fallbackAnswer(message)` 按是否含中文选择中/英文案，并在 `agent.test.ts` 增加断言。

## 第 6 轮：真实模型验证（live 测试，跑完删除）

用真实 DeepSeek 端点跑三条：

- 中文提问 → `我可以帮你采集B站、抖音、小红书的评论……`（中文）
- 英文提问 → `I can collect comments from Bilibili, Douyin and Xiaohongshu links……`（英文）
- 中文输入跑 parse prompt → `{"entities":[{"name":"国家统计局",...},{"name":"2025 年",...}],"claims":["国家统计局今天发布数据","2025 年中国新能源汽车产量达到 1600 万辆"]}`，**键名英文、值保持中文**

语言跟随规则按预期工作。

## 第 7 轮：验证结果

- `pnpm typecheck` 全绿。
- `vitest run` 18 个文件 / 114 个用例全过（原 105 + 新增 9）。
- `pnpm lint` 仍报 1 个**既有** error（`views/diagnose/index.vue` 716 行 > 700），`git status` 确认该文件本轮未改动，留待 P2 前端拆分时处理。