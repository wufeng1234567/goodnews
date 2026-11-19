# P4 阶段记录（2026-11-17）

来源：`/goal` 的 Done when 第 5、7 条。

## 目标

1. 新增 3 个 reviewer 英文提示词（evidence / attribution / redteam）。
2. `DiagnosisCard` 增加可选 `reviews` 字段。
3. `review` 阶段实装：每个 reviewer 独立 25s 超时，失败标 degraded，不阻塞卡片。
4. 支持 `DIAGNOSIS_REVIEW=off` 关闭。
5. 前端新增「检索轨迹」「专家审查」两个折叠区，复用 `CollapsibleCard`。
6. 拆分 `diagnose/index.vue`，降到 700 行以内（同时消掉既有 lint error）。

## 约束

- 不改现有卡片字号、间距、排版。
- 只新增可选字段，不改既有契约字段。
- 不新增依赖。