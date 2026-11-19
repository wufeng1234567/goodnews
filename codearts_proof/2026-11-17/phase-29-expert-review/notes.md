# P4 实现记录（2026-11-17）

## 一、改动清单

### 新增

| 文件 | 作用 |
|---|---|
| `services/llm/prompts/reviewer-evidence.ts` | 证据审查官提示词 |
| `services/llm/prompts/reviewer-attribution.ts` | 归属与语境审查官提示词 |
| `services/llm/prompts/reviewer-redteam.ts` | 反方审查官提示词 |
| `apps/web/src/views/diagnose/components/PointList.vue` | 观点列表 |
| `apps/web/src/views/diagnose/components/DiagnosisTracePanel.vue` | 检索轨迹折叠区 |
| `apps/web/src/views/diagnose/components/DiagnosisReviewPanel.vue` | 专家审查折叠区 |

### 修改

| 文件 | 改动 |
|---|---|
| `packages/contracts/src/diagnosis.ts` | review 类型 + `card.reviews?` |
| `services/llm/prompts/index.ts` | 注册 3 个 reviewer prompt |
| `services/diagnosis/pipeline/review.ts` | 从占位改为三路并行审查 |
| `services/diagnosis/pipeline/types.ts` | `ctx.reviews` |
| `services/diagnosis/pipeline/assemble.ts` | 卡片写入 `reviews: ctx.reviews ?? []` |
| `apps/web/src/api/resources.ts` | 前端 review 类型与中文标签 |
| `apps/web/src/views/diagnose/index.vue` | 接入三个组件，删除重复逻辑与样式 |
| `tests/diagnosis-pipeline.test.ts` | 新增 4 个 review 用例 |

## 二、关键设计

### 1. 为什么并行而不是串行

方案原文写"串行多角色调用"。实测单次 reviewer 最长 21.2s，串行三次最坏 75s，加上检索 15s 会逼近 120s 上限。改为 `Promise.all` 并行，总耗时收敛到最慢的那一路（本次 30.7s）。每路仍有独立 25s 超时，互不影响。

### 2. 为什么 reviewer 只拿结构化摘要，不拿推理链

`buildReviewPayload` 只传用户问题、claims、points（含摘录）、domains、queries，不传任何模型上一步的推理文本，避免自评偏差。

### 3. 为什么 blocker 不自动删观点

删掉观点会让用户看不到"被谁判为有问题"，也无法反馈误报。当前策略是保留观点、把 blocker 写进 trace warnings，前端在专家审查区展示。后续可以基于 findings 给 point 加角标。

### 4. 前端为什么能复用 CollapsibleCard

`--color-surface` / `--color-border` 在 `tokens.css` 里已映射到 `--gn-card` / `--os-border-soft`，与 diagnose 页同一套暖纸色令牌，复用不会出现样式体系冲突。

### 5. index.vue 是怎么降到 611 行的

- script 删除 `showAllPoints` / `visiblePoints` / `hiddenCount` / `pointsCopyText`（约 18 行）。
- 观点 section 25 行 → `PointList` 6 行。
- `<details>` 检索摘要 25 行 → `DiagnosisTracePanel` 1 行 + `DiagnosisReviewPanel` 5 行。
- 样式删除 `.chips` / `.chip` / `.claims` / `.more-btn` / `.folded__*` / `.detectors-list`（约 60 行）。

## 三、坑

1. **`process.env` 读取时机**：`isReviewEnabled()` 在阶段执行时读取，测试可以临时设置 `DIAGNOSIS_REVIEW=off` 并在 `finally` 删除。
2. **reviewer prompt 与 summary prompt 共用 `llm.complete`**：测试里必须按 system prompt 前缀分流，否则 parse / search-plan / summary 都会被 reviewer 的 mock 返回污染。
3. **`contracts` 必须重新构建**：`@goodnews/contracts` 是构建产物依赖，新增类型后直接跑 server 的 tsc 会报"没有导出成员"，需先 `pnpm --filter @goodnews/contracts build`（`pnpm typecheck` 已包含这一步）。
4. **一次误编辑**：`index.vue` 删除重复块时方向写反，导致重复定义，已用 `replaceAll` 修正并复查无残留引用。

## 四、已知边界

- attribution reviewer 本次耗时 21.2s，接近 25s 上限。若模型变慢会落到 degraded。可考虑把 payload 里的 excerpt 从 400 字降到 200 字。
- 前端只展示 findings，没有把 blocker 关联到具体观点卡片的角标（P5 之后可做）。