# AI 交互摘要（2026-11-17，P4）

## 第 1 轮：契约与提示词

- `packages/contracts/src/diagnosis.ts` 新增 `DiagnosisReviewSeverity` / `DiagnosisReviewFinding` / `DiagnosisReviewerId` / `DiagnosisReview`，`DiagnosisCard` 增加 `reviews?: DiagnosisReview[]`。
- 新增三份全英文 reviewer 提示词：
  - `reviewer-evidence`：摘要是否超出原文、来源等级、时间冲突、缺摘录、关系标注错误。
  - `reviewer-attribution`：说话人不明、时间线冲突、语境缺失、断章取义、实体歧义。
  - `reviewer-redteam`：过度结论、单一来源、把「没找到」当「不存在」、覆盖缺口、虚假平衡。
- 三份都包含 `## LANGUAGE RULE (highest priority)`，注册进 `PROMPT_IDS`（3 → 7）。

## 第 2 轮：review 阶段

- `REVIEWERS` 三个配置，`temperature` 分别 0.1 / 0.1 / 0.2。
- 三路**并行**执行（方案原文写串行，这里改为并行：每次调用独立超时 25s，串行最坏 75s + 检索 15s 会触及 120s 上限）。
- 输出用 `parseReviewFindings` 严格校验：severity 白名单、空 message 丢弃、target/code 兜底、最多 20 条。
- 关闭条件三层：`DIAGNOSIS_REVIEW=off` → 跳过；模型无 Key → 跳过；没有观点 → 跳过。
- 全部 reviewer 失败 → 阶段 status `degraded`；部分失败 → `ok` + degraded 标记，卡片照常返回。
- blocker 命中只写进 trace warnings，不自动删观点。

## 第 3 轮：前端

新增三个组件：

| 组件 | 作用 |
|---|---|
| `PointList.vue` | 观点列表、复制、查看更多 |
| `DiagnosisTracePanel.vue` | 检索轨迹：7 域状态、实体、原子陈述、检测器 |
| `DiagnosisReviewPanel.vue` | 专家审查：三路结论、severity 标签、建议 |

`index.vue` 从 717 行降到 611 行，既有的 `max-lines` lint error 随之消失。

## 第 4 轮：验证

- `pnpm exec vitest run`：20 文件 / 140 用例通过（P3 末 136，新增 4 个 review 用例）。
- `pnpm lint`：0 error / 2 warning（两条 warning 都是既有问题）。
- `pnpm build`：前后端均构建成功。
- 真实链路：3 位 reviewer 全部返回，evidence 7 条、attribution 5 条、redteam 5 条，耗时 10.5s / 21.2s / 6.5s，总 30.7s。attribution 接近 25s 超时，属于需要关注的边界。