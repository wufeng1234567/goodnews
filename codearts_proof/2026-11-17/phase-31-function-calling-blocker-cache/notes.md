# 实现记录（2026-11-17，phase-31）

## 一、改动清单

### 新增

| 文件 | 作用 |
|---|---|
| `apps/server/src/agent/schema.ts` | zod v3 → JSON Schema 转换器 |
| `apps/server/tests/function-calling.test.ts` | 6 个用例：schema 转换、客户端 tool_calls 解析、Agent tool loop |
| `apps/server/tests/search-cache.test.ts` | 3 个用例：缓存命中、物理清理、空清理 |

### 修改

| 文件 | 改动 |
|---|---|
| `services/llm/client.ts` | tools 注入、tool_calls 流式累积、tool 消息序列化 |
| `agent/tools.ts` | `toLlmTools()`、`ToolDefinition.schema` 改 `z.ZodTypeAny` |
| `agent/runtime.ts` | `runWithTools` / `streamAssistant` / `executeToolCall` / `serializeToolResult` / `updateContext`；规则规划保留为降级 |
| `services/diagnosis/pipeline/assemble.ts` | blocker findings 聚合到观点 |
| `services/diagnosis/pipeline/run.ts` | 分析结束后清理过期缓存 |
| `infra/db/repositories/diagnosis-repository.ts` | `purgeExpiredCache()` |
| `packages/contracts/src/diagnosis.ts` | `DiagnosisPoint.reviewBlockers?` |
| `apps/web/src/api/resources.ts` | 前端类型同步 |
| `apps/web/src/views/diagnose/components/PointCard.vue` | 「专家阻断 N」角标 |

## 二、关键设计

### 1. 为什么手写 zod → JSON Schema

zod 3.24 没有 `toJSONSchema`，加 `zod-to-json-schema` 违反「不新增依赖」。7 个工具只用到有限类型，手写转换器约 100 行，且未知类型返回 `{}`——模型可以自由填参，最终仍由 `schema.parse()` 兜底校验，不会产生越权副作用。

### 2. 为什么保留规则规划

function calling 依赖网关支持 `tools`。本地网关、第三方 OpenAI-compatible 服务不保证支持。保留 `planSteps()` 作为 fallback，行为与改造前一致，避免「模型不支持 tools 就完全不可用」。

降级条件：无 Key、首轮模型调用抛错、模型既无文本也无工具调用。

### 3. 为什么最多 3 轮

防止模型陷入工具循环。3 轮足够覆盖「采集 → 评价 → 导出」这类多步任务，也比无限循环更可控。

### 4. 为什么 tool 结果要带 blocks

第一版只回 `{ ok, summary }`，真实链路里模型明确说「拿不到具体字段」。工具的真实产出在 `blocks.payload` 里（配置文本、评价结果、诊断卡）。回传时带 payload 但限制 12000 字符，兼顾信息量与上下文安全。

### 5. 为什么 blocker 只标角标不删观点

删观点会让用户看不到「哪条被专家判为有问题」，也无法反馈误报。角标 + title 展示完整意见，保留最终判断权给用户，符合产品「不做真假二元判断」的定位。

### 6. 为什么清理放在分析结束

不需要额外定时任务，分析是最自然的触发点。清理失败被 try/catch 吞掉，不影响主流程；下次分析会重试。

## 三、坑

1. **ZodArray 的 max 不在 `_def.checks`**：zod v3 把 `minLength/maxLength` 放在 `_def` 上（`{ value }` 结构），第一版读 checks 导致 `maxItems` 丢失，测试直接抓到。
2. **`RequestInfo` 在 server tsconfig 下不存在**：node 类型没有 DOM lib，测试里 `vi.fn<(input: RequestInfo | URL, ...)>` 报 TS2552，改成 `string | URL`。
3. **ESLint 不忽略下划线参数**：`vi.fn(async (_url, _init) => ...)` 报 4 个 unused error，改用 `vi.fn<签名>()` + `mockImplementation`。
4. **流式 tool_calls 是增量**：`delta.tool_calls[i].function.arguments` 分多帧到达，必须按 index 累加字符串，不能每帧覆盖。
5. **`assistant` 消息带 tool_calls 时 content 必须允许为空**：OpenAI 协议接受 `content: null`，这里统一发 `content || null`。
6. **文件被外部格式化进程 touch**：多次 edit 报「文件已修改」，重新读取后再改即可。

## 四、与上一轮的关系

上一轮 P3–P5 完成了 provider 链、专家审查、Agent 工具接入；本轮把三处「能用但不完整」的地方补成闭环：

| 上一轮状态 | 本轮 |
|---|---|
| Agent 用正则选工具，工具描述不进模型 | 模型自主 function calling，规则仅兜底 |
| blocker 只出现在专家审查区 | 关联到具体观点角标 |
| 缓存只有 TTL 判断，过期行永久堆积 | 每次分析后物理删除 |