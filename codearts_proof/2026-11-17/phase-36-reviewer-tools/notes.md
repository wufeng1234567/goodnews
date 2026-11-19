# 实现记录（2026-11-17，phase-36）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `services/llm/client.ts` | 新增 `completeWithTools` |
| `services/diagnosis/pipeline/review.ts` | `SEARCH_EVIDENCE_TOOL`、`runReviewer` 工具循环、超时 45s、`reviewOnce` 依赖 `StageDeps` |
| `services/llm/prompts/reviewer-*.ts` | 允许调用 `search_evidence`（最多两次） |
| `tests/diagnosis-pipeline.test.ts` | mock 增加 `completeWithTools`；新增专家调工具用例 |
| `tests/__snapshots__/prompts.test.ts.snap` | 三份 prompt 更新 |

## 二、为什么把工具限制为 search_evidence

reviewer 的职责是「审查」，不是「重新做一遍分析」。只给它一个补充检索能力，既能补证据，又不会触发采集、导出、改配置这类副作用工具。

## 三、为什么最多 2 轮

- 1 轮通常够：模型缺证据 → 搜一次 → 出结论；
- 2 轮覆盖「搜一次发现方向不对再换关键词」；
- 超过 2 轮说明模型在打转，强制收口。

## 四、为什么超时提到 45s

单轮链路 = 模型决策（约 5-10s）+ 检索（3-12s）+ 模型出结论（5-15s），两轮最坏接近 40s。25s 会把正常路径打成 degraded。

## 五、坑

1. **`complete` 不支持 tools**：必须新增 `completeWithTools`，否则只能改 `stream` 调用点，影响面更大。
2. **测试 mock 缺方法**：review 从 `complete` 切到 `completeWithTools` 后，原有 mock 会抛错导致全部 degraded，需要在 `createKeyedDeps` 里补方法。
3. **prompt 快照再次失效**：三份 reviewer prompt 改动后快照需 `-u` 更新。
4. **`LlmToolCall` 未使用**：改完 import 后 tsc 报 TS6196，删除即可。

## 六、成本与耗时预期

- 最坏情况：三位专家各调 2 次检索 + 2 次模型；
- 实测上限由 45s 单路超时兜底，三路并行总耗时不超过约 45s + 前置阶段；
- 正常情况（专家不调工具）与之前一致，仍是 25s 左右。