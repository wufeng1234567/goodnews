# 实现记录（2026-11-17，phase-33）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `services/diagnosis/pipeline/types.ts` | `DiagnosisContext.progress?` |
| `services/diagnosis/pipeline/run.ts` | `PipelineOptions.onProgress` + 阶段文案表 |
| `services/diagnosis/pipeline/plan.ts` | 解析与检索式生成并行；去掉重复进度 |
| `services/diagnosis/pipeline/search.ts` | 每域返回上报 `n/7` |
| `services/diagnosis/pipeline/fetch.ts` | 每篇正文上报 `n/6` |
| `services/diagnosis/pipeline/align.ts` | 上报「正在为 N 条来源生成观点摘要」 |
| `services/diagnosis/pipeline/review.ts` | 每个 reviewer 上报 `n/3` |
| `services/diagnosis/service.ts` | `diagnose(input, options?)` |
| `agent/tools.ts` | `ToolContext.onProgress?` + 透传 |
| `agent/runtime.ts` | `executeToolCall` 注入 `onProgress` → `status(tool_progress)` |
| `apps/web/src/composables/useAgentChat.ts` | `elapsed` 计时 + 清理 |
| `apps/web/src/views/chat/index.vue` | 超过 3 秒显示已用时 |
| `apps/server/tests/diagnosis-pipeline.test.ts` | 进度上报用例 |

## 二、为什么用回调而不是轮询接口

分析是单次 HTTP/SSE 请求，没有可轮询的任务 ID。回调沿调用链下沉，改动小、延迟为零，也不需要新增数据库表或接口。

## 三、为什么进度文案用「阶段 + 计数」而不是百分比

各阶段耗时差异大（检索 3s、观点生成 8s、审查 12s），按阶段数算百分比会严重失真。`7/7 个域已返回`、`6/6 篇正文`、`3/3 位专家` 是真实计数，用户能直接判断还剩多少。

## 四、为什么 align 单独加提示

真实链路里 `align`（为 10 条来源生成摘要）耗 8.4 秒，是除审查外最长的静默段。它是一次批量 LLM 调用，无法细分，所以明确告知「正在为 N 条来源生成观点摘要」，把工作量暴露出来。

## 五、性能优化的取舍

`parseInput` 与 `planQueries` 互不依赖，都是「输入文本 → JSON」，并行是纯收益：

- 并发两次 DeepSeek 调用，网关支持；
- 用 `Promise.allSettled` 而不是 `Promise.all`：任一失败不影响另一个，失败侧走原有降级；
- 最坏耗时从 35s 降到 20s。

没有进一步拆分 `buildPoints`（按来源分批）：会翻倍 token 成本，且 JSON 合并容易出错，收益不如预期。

## 六、坑

1. **阶段标签与子进度重复**：初版 `plan` 阶段同时发「正在解析消息并生成检索式」和「正在解析消息与生成检索式」，措辞还不一致。删掉子阶段那条，统一由 `run.ts` 发阶段标签。
2. **`search` 首条与阶段标签同时刻**：改为 `正在并行检索 7 个来源域（0/7）`，与后续 `n/7` 形成连续序列。
3. **测试断言随文案漂移**：改文案后 `progress reporting` 用例失败，按新文案更新断言（阶段文案属于对外可见内容，测试锁定是合理的）。
4. **计时器泄漏**：`setInterval` 必须在 `finally` 和 `onScopeDispose` 两处清理，否则切换页面后仍在跑。

## 七、仍可优化（未做）

- `align` 的批量摘要仍是 8–15 秒，如需更快可改成「先出前 3 条观点、其余异步补齐」，但会改变卡片一次性呈现的语义。
- 检索域里 `youtube` / `fact_check` 经常 empty，仍要等满 12s 超时；可按 provider 返回情况提前短路。