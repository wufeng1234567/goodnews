# AI 交互摘要（2026-11-17，P5）

## 第 1 轮：工具注册

- `events.ts` 的 `UI_BLOCK_TYPES` 增加 `diagnosis_card`，前端 `types/agent.ts` 同步。
- `tools.ts` 新增 `analyzeSchema`（text 2–20000 字、imageUrls 最多 4 个合法 URL）。
- `ToolName` 增加 `analyze_information`；`ToolContext` 增加可选 `diagnosis?: DiagnosisService`。
- 工具执行：调用 `ctx.diagnosis.diagnose(input)`，返回 `diagnosis_card` block，summary 直接用卡片 headline。
- 未注入 diagnosis 时返回 `CAPABILITY_UNAVAILABLE`；执行异常返回 `INTERNAL`。

## 第 2 轮：意图分支

`planSteps()` 在 `wantsEvaluate` 之后、`热点` 之前插入：

```ts
if (/分析|核实|查出处|出处|可信|是真的吗/.test(message)) return ['analyze_information']
```

放在 `wantsEvaluate` 之后是为了保持既有「评价 / 核查 / 评估 → evaluate_content」行为不变。

## 第 3 轮：前端渲染

`BlockRenderer.vue` 新增 `diagnosis_card` 分支，复用 `CollapsibleCard`，展示 headline、understanding、观点数/来源数、前 5 条观点链接。

## 第 4 轮：验证

- `agent.test.ts` 新增意图断言（分析 / 可信 / 核实）。
- 全量测试 141 通过。
- 真实链路跑通工具：`ok: true`、`blockType: diagnosis_card`、`points: 8`、28s。

## 踩坑

编辑 `TOOLS` 数组末尾时括号层级写错两次（`execute` 方法与工具对象的闭合顺序），`tsc` 报 `TS1136/TS1005`，按行号读回后修正。教训：在数组字面量末尾追加对象时，先确认「方法体 `}` / 对象 `}` / 数组 `]`」三层结构再替换。