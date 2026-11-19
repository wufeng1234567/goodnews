# AI 交互摘要（2026-11-17，phase-31）

## 第 1 轮：现状核对

- `LlmClient.stream()` 只发 `model/messages/stream/temperature`，不认 `tools`，也不解析 `tool_calls`。
- `AgentRuntime` 完全依赖 `planSteps()` 正则选意图，工具描述从未进入模型上下文。
- `DiagnosisPoint` 没有承载审查结论的字段；`PointCard` 头部只有来源身份与关系两个 pill。
- `DiagnosisRepository` 有 `getCache/setCache`，没有删除过期行的方法。
- zod 版本 3.24.1，**没有** `z.toJSONSchema`，也不能加 `zod-to-json-schema` 依赖。

## 第 2 轮：function calling 实现

1. `agent/schema.ts`：手写 zod v3 → JSON Schema 转换，覆盖 string(min/max/url/email)、number(int/min/max)、boolean、enum、literal、array(max)、optional/default/nullable、effects、object(nested)。
2. `LlmClient`：
   - 新增 `LlmToolDefinition`、`LlmToolCall`；
   - `LlmMessage` 扩展 `assistant.toolCalls` 与 `tool` 角色；
   - `stream(messages, signal, { tools })` 请求体注入 `tools` + `tool_choice: 'auto'`；
   - 流式累积 `delta.tool_calls[index]`，结束后一次性 yield 完整调用；
   - `toApiMessages()` 负责把 assistant tool_calls 与 tool 结果序列化回 OpenAI 协议。
3. `tools.ts`：新增 `toLlmTools()`，把 7 个工具的 zod schema 转成 function 定义。
4. `AgentRuntime`：
   - 新增 `runWithTools()`，最多 3 轮：模型决策 → 执行工具 → 结果回传 → 继续；
   - `streamAssistant()` 复用原有 reasoning/content 流式推送；
   - `executeToolCall()` 复用 `withTimeout`、事件推送、context 维护；
   - 无 Key / 网关不支持 tools / 首轮空输出 → 返回 `fallback`，继续走 `planSteps`。

## 第 3 轮：真实链路暴露的问题

第一次真实验证时，模型正确选择了 `model_config` 工具并执行成功，但回答是：

> 返回值里只有一句摘要「当前模型配置」，没有带出具体字段，所以我拿不到实际的配置

原因：回传给模型的 tool 消息只有 `{ ok, summary }`。

修复：`serializeToolResult()` 回传 `{ ok, summary, blocks: [{ type, payload }] }`，超过 12000 字符时只回摘要并提示「明细以界面卡片为准」。

二次真实链路：

> 当前模型配置如下：服务商 deepseek / 模型 deepseek-flash / Base URL https://api.deepseek.com / API Key sk-***

闭环成立。

## 第 4 轮：blocker 角标

- 契约 `DiagnosisPoint.reviewBlockers?: string[]`。
- `assemble` 阶段在 review 之后聚合 `severity === 'blocker'` 且 `target === point.id` 的 finding，去重后写入对应观点。
- 前端 `PointCard` 头部新增红色 pill「专家阻断 N」，`title` 展示完整意见。
- 测试：构造两个观点 + 一条 blocker + 一条 warning，断言只有目标观点带角标、warning 不进入角标。

## 第 5 轮：缓存清理

- `DiagnosisRepository.purgeExpiredCache(now)`：`DELETE FROM search_cache WHERE expires_at <= ?`，返回删除条数。
- `runDiagnosisPipeline` 在 `save` 之后调用，异常吞掉并注释说明，不影响分析结果。
- 测试 3 条：未过期命中、过期物理删除（1 条）、无过期时返回 0。

## 第 6 轮：验证

- `pnpm typecheck` exit=0
- `pnpm exec vitest run` exit=0，22 文件 / **151 用例**（上一轮 141，新增 10）
- `pnpm build` exit=0
- `pnpm lint` exit=0（0 error / 2 既有 warning）
- 真实 function calling：模型自主选择 `model_config`，工具执行成功，回答带出 provider/model/baseUrl