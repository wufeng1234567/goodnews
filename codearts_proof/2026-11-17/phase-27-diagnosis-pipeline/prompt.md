# P2 阶段需求记录（2026-11-17）

## 来源

承接 `phase-26-info-analysis-pipeline-plan` 的方案，用户回复：

> 继续

即按方案推进 P2：把 `services/diagnosis/service.ts` 中线性串完的 13 步拆成七阶段 pipeline，**保持对外行为不变**。

## 本阶段范围

- 拆分为 normalize / plan / search / fetch / align / review / assemble。
- 每阶段返回 `StageResult`，编排器记录 trace（trace 不进卡片契约）。
- 补齐阶段级测试（mock 掉检索与正文抓取，不依赖网络）。
- 用真实 DeepSeek 链路跑一次完整分析，确认卡片仍能正常产出。

## 不在本阶段

- 不改检索策略（仍是 7 域）。
- 不接 SearchProvider / 专家审查 / Agent 工具（P3–P5）。
- 不改前端。