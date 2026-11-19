# P5 阶段记录（2026-11-17）

来源：`/goal` 的 Done when 第 6、7 条（检索轨迹在 P4 已完成，P5 补齐 Agent 接入）。

## 目标

1. 在 `agent/tools.ts` 注册 `analyze_information` 工具，内部调用 `DiagnosisService`。
2. `planSteps()` 对「分析 / 核实 / 查出处 / 出处 / 可信 / 是真的吗」返回该工具。
3. 新增 `diagnosis_card` UI block，前端 `BlockRenderer` 能渲染。
4. `app.ts` 注入 `diagnosis` 到 `ToolContext`。
5. `agent.test.ts` 断言意图分支。

## 约束

- 不改既有工具行为。
- `ToolContext.diagnosis` 用可选字段，避免破坏既有测试的构造。