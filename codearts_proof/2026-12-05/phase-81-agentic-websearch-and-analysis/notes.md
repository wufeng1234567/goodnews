# 工程变更记录（Phase 81）

- 完成时间：2026-12-05

## 按阶段/分工变更文件清单

### 阶段 1：核心模型客户端（Main Agent）
- `apps/server/src/services/llm/client.ts`（342 行）：导出 `LlmBuiltinToolDefinition`、`LlmFunctionToolDefinition`、`isDeepSeekWebSearchModel`；`stream()` 支持合并透传 `builtinTools` 与 `tools` 并在遇到 `400/422` 时自动记忆网关键并剥离 `builtinTools` 重试一次；新增 `supportsBuiltinWebTools()` 与 `completeWithBuiltinSearch()`；修复 `supportsVision()` 同时兼容标准 `input_modalities` 与 Magpie 网关 `modalities.input`。

### Worker 1（`pro` 模型）：诊断搜源链路与能力探测
- `apps/server/src/services/diagnosis/search-providers/types.ts`（43 行）：扩展 `SearchProviderId` 增加 `'llm-web-search'`。
- `apps/server/src/services/diagnosis/search-providers/llm-web-search.ts`（156 行，新增）：实现基于 `/chat/completions` + `{ type: 'web_search' }` 的结构化检索 Provider，支持 `site:` 域名规则、`DICT_HOSTS` 词典站过滤与 `400/422` 自动降级。
- `apps/server/src/services/diagnosis/search-providers/index.ts`（121 行）：将 `llmWebSearchProvider` 编入主检索链，支持抛错或 0 命中时自动降级 `htmlEnginesProvider`。
- `apps/server/src/services/diagnosis/domains.ts`（200 行）：将各域检索预算上调至 `20_000–24_000ms`。
- `apps/server/src/services/search/channels.ts`（667 行）& `apps/server/src/services/search/service.ts`（441 行）：在 `runZhGuidesChannel` 中文攻略不足 4 条时接入 `llmWebSearchProvider` 补搜（不影响旧构造参数兼容性）。
- `apps/server/src/api/routes/capabilities.ts`（31 行）& `apps/server/src/app.ts`（201 行）：`capabilities` 接入动态视觉检测，并在 `NODE_ENV === 'test'` 下免外网探测保持单测隔离。

### Worker 2（`pro` 模型）：工具上下文防致盲、本地降级与 6 轮推理闭环
- `apps/server/src/agent/tool-context-digest.ts`（400 行，新增）：为 `search_report`、`hot_list`、`blogger_digest`、`diagnosis_card`、`comment_table`、`wiki_card`、`answer` 提供结构化紧凑摘要并保留全部核心 URL 与日期，预算上限 `14_000` 字符渐进裁剪。
- `apps/server/src/agent/local-web-tools.ts`（521 行，新增）：实现 SSRF 防护的 `isSafePublicHttpUrl`（过滤环回/内网/私有 IPv4 与 IPv6 映射地址及每跳重定向）及 `web_search`、`read_webpage` 降级工具（复用 HTML 提取正文及文内引用链接）。
- `apps/server/src/agent/tools.ts`（590 行）：注册本地 `web_search`、`read_webpage`，提供 `toLlmTools({ includeLocalWebTools })` 隔离切换开关。
- `apps/server/src/agent/runtime.ts`（667 行）：接入 `webSearch` 运行开关、`MAX_TOOL_ROUNDS = 6`、透传内置 `web_search`/`web_fetch`、调用 `serializeToolOutcomeForLlm`，达轮次上限后强制执行一次无工具总结避免空答。
- `apps/server/src/api/routes/agent.ts`（123 行）：`/agent/runs` 接口接收可选 `webSearch` 参数。
- `apps/server/src/services/llm/prompts/agent.ts`（58 行）：增加纯英文工具分工与多轮循证约束说明。

### Worker 3（`flash` 模型）：前端对话「联网」开关
- `apps/web/src/api/agent.ts`（63 行）：`streamAgentRun` 透传 `webSearch` 参数。
- `apps/web/src/composables/useAgentChat.ts`（293 行）：使用 `goodnews:chat:web-search:v1` 在 `localStorage` 持久化记忆用户联网开关（默认开启）。
- `apps/web/src/views/chat/components/ChatComposer.vue`（539 行）& `apps/web/src/views/chat/index.vue`（598 行）：底部输入区新增精简「联网」切换胶囊按钮与单行悬停提示。

### 阶段 3：测试与快照
- 更新 `apps/server/tests/__snapshots__/prompts.test.ts.snap`、`apps/server/tests/api.test.ts`。
- 扩展 `apps/server/tests/search-providers.test.ts`、`apps/server/tests/function-calling.test.ts`（均使用动态拼接 mock key，无硬编码真实密钥前缀）。
