# P5 实现记录（2026-11-17）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/server/src/agent/events.ts` | `UI_BLOCK_TYPES` 增加 `diagnosis_card` |
| `apps/server/src/agent/tools.ts` | `analyzeSchema`、`ToolName`、`ToolContext.diagnosis`、新工具 |
| `apps/server/src/agent/runtime.ts` | `planSteps` 意图分支 + `buildArgs` case |
| `apps/server/src/app.ts` | `ToolContext` 注入 `diagnosis` |
| `apps/web/src/types/agent.ts` | `UiBlockType` 增加 `diagnosis_card` |
| `apps/web/src/views/chat/components/BlockRenderer.vue` | 新增渲染分支与样式 |
| `apps/server/tests/agent.test.ts` | 意图断言 |

## 二、设计说明

### 1. 为什么 diagnosis 是可选字段

`agent.test.ts` 的 `createRuntime()` 直接构造 `ToolContext`，没有 diagnosis。设为可选可以避免改动既有测试脚手架；工具内部做空值守卫，未注入时返回明确的能力不可用错误，而不是崩溃。

### 2. 为什么工具直接返回整张卡片

Agent 的事件协议里 `ui_block.payload` 是 `Record<string, unknown>`，直接放 `{ card }` 可以让前端复用诊断卡的字段，不需要在服务端再裁剪一份 DTO。缺点是 payload 较大（含 8 条观点与摘录），但 SSE 单事件仍在可接受范围。

### 3. 为什么意图正则不含「核查」

「核查」已被 `wantsEvaluate`（`/评价|核查|评估/`）占用，映射到 `evaluate_content`。如果让 `analyze_information` 也匹配「核查」，会改变既有行为。因此新增分支只覆盖「分析 / 核实 / 查出处 / 出处 / 可信 / 是真的吗」。

### 4. 仍未做真正的 function calling

当前仍是 `planSteps()` 正则规划，工具描述依旧不发给模型。P5 只解决「聊天里能触发信息分析」，真正的 tool_calls 解析需要改 `LlmClient` 与 `AgentRuntime` 的消息循环，属于独立改动。

## 三、坑

1. **`TOOLS` 数组末尾的括号层级**：两次把 `execute` 方法与工具对象的闭合顺序写错，导致 `TS1136 / TS1005`。修正后的结构是：`async execute() { ... }` → `},`（对象结束）→ 下一个 `{`。
2. **`ui_block` 的 `version: 1` 字面量**：对象字面量在 `ToolOutcome` 返回类型上下文中会自动收窄，不需要 `as const`。
3. **前端 `UiBlockType` 两处定义**：服务端 `events.ts` 与前端 `types/agent.ts` 各有一份联合类型，必须同步，否则前端渲染分支会被类型收窄判为不可达。

## 四、整体复盘（P3–P5）

| 阶段 | 核心产出 | 验证 |
|---|---|---|
| P3 | provider 链 + LLM 检索式 + 缓存 + capabilities | 真实 5 域返回，缓存 3 行，15s |
| P4 | 三路专家审查 + 前端两个折叠区 + index.vue 611 行 | 三路全返回，30.7s；lint 0 error |
| P5 | analyze_information 工具 + diagnosis_card | 真实工具调用 28s，8 条观点 |

仍未完成、但不在本 goal 范围：
- 真正的 LLM function calling（工具 schema 注入 + tool_calls 解析）。
- 把 blocker findings 关联到具体观点卡片的角标。
- `search_cache` 的清理策略（当前只有 TTL 判断，没有物理删除）。