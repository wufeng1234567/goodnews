# AI 交互摘要（2026-11-17，phase-33）

## 第 1 轮：现状

- 运行状态条只消费 `status` 事件，而工具执行期间只有一条 `calling_tool`（「正在分析信息来源」）。
- 信息分析 pipeline 内部完全没有对外回调，7 个阶段全部静默。
- `plan` 阶段把「实体解析」和「检索式生成」两个独立 LLM 调用串行执行，白白多等约 10–15 秒。

## 第 2 轮：打通进度通道

链路：

```
pipeline(ctx.progress) → DiagnosisService.diagnose(input, { onProgress })
  → ToolContext.onProgress → AgentRuntime.executeToolCall
  → SSE status(stage: 'tool_progress') → 前端 stage.message
```

改动：

- `pipeline/types.ts`：`DiagnosisContext.progress?`
- `pipeline/run.ts`：新增 `PipelineOptions`，每个阶段开始推送阶段文案
- `services/diagnosis/service.ts`：`diagnose(input, options?)`
- `agent/tools.ts`：`ToolContext.onProgress?`，`analyze_information` 透传
- `agent/runtime.ts`：`executeToolCall` 注入 `onProgress`，转成 `status(tool_progress)` 事件

## 第 3 轮：两级进度文案

阶段级（run.ts）：

| 阶段 | 文案 |
|---|---|
| normalize | 正在整理输入 |
| plan | 正在解析消息并生成检索式 |
| search | 正在检索来源 |
| fetch | 正在抓取正文 |
| align | 正在生成观点卡片 |
| review | 专家审查中 |
| assemble | 正在整理结论 |

子任务级：

- search：`正在并行检索 7 个来源域（0/7）` → `正在检索来源（n/7 个域已返回）`
- fetch：`正在抓取正文（n/6）`
- align：`正在为 N 条来源生成观点摘要`（解决 8–15 秒静默）
- review：`专家审查中（n/3）`

## 第 4 轮：性能优化

`plan` 阶段改为 `Promise.allSettled([parseInput, planQueries])` 并行：

- 原来：解析（≤20s）→ 检索式（≤15s），最坏 35s；
- 现在：两者并行，最坏 20s。

真实链路总耗时从 45s+ 降到 **28.6s**（同一输入、同一模型）。

## 第 5 轮：前端已用时

`useAgentChat` 增加 `elapsed`（秒），`send` 开始时启动计时、`finally` 停止，`onScopeDispose` 兜底清理。

运行状态条超过 3 秒后显示 `{{ elapsed }}s`，让用户对长任务有预期。

## 第 6 轮：真实验证

真实链路进度时间线（同一输入）：

```
+1ms     正在整理输入
+1ms     正在解析消息并生成检索式
+3012ms  正在检索来源（1/7 个域已返回）
...
+3107ms  正在检索来源（7/7 个域已返回）
+3108ms  正在抓取正文（0/6）
+3416ms  正在抓取正文（6/6）
+3416ms  正在为 10 条来源生成观点摘要
+11818ms 专家审查中（0/3）
+19746ms 专家审查中（1/3）
+28627ms 专家审查中（3/3）
+28627ms 正在整理结论
[elapsed] 28630ms points 8
```

每个静默段都不超过约 8 秒。

## 第 7 轮：验证

- 新增进度上报测试：断言阶段文案与三类子进度都出现。
- 全量 22 文件 / **152 用例**通过，typecheck / lint / build 全绿。