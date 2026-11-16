# Phase 11 过程记录

时间：2026-11-17

## 后端

- `packages/contracts/src/diagnosis.ts`
  - 新增 `DiagnosisEntityProfile`、`DiagnosisDomainStatus`、`DiagnosisPoint`、`DiagnosisContradiction`、`DiagnosisSourceIdentity`。
  - `DiagnosisCard` 增加 `understanding`、`entityProfile`、`points`、`contradictions`、`notFound`、`domains`、`uncoveredDomains`；`nextSteps` 改为可点击链接数组。
  - 新增 `speech_attribution` 标签与身份/问题类型中文映射。
  - `DiagnosisFeedbackRequest` 增加 `pointId`。

- `apps/server/src/infra/db/migrations.ts`
  - version 4：`diagnosis_feedback` 增加 `point_id`。

- `apps/server/src/services/diagnosis/profile.ts`（新增）
  - 语言、地域、问题类型、时间线索、言论类型、场合、英文检索词。

- `apps/server/src/services/diagnosis/domains.ts`（新增）
  - 7 个固定检索域，独立超时、失败重试一次、域状态归一化。
  - DeepSeek 官方 Key 不可用时只跑国内 HTML 域，其余标 skipped。

- `apps/server/src/services/diagnosis/points.ts`（新增）
  - LLM 生成观点摘要与 relation；失败用规则兜底。
  - 来源身份按域名二次判定；矛盾分栏；未找到说明；动态检索链接。

- `apps/server/src/services/diagnosis/service.ts`
  - 改为“实体属性 → 多域并行 → 观点卡片 → 诊断卡”的线性流程。
  - 检测器仅记录输入解析、多域检索、图片反搜、评论抽样。

- `apps/server/src/api/routes/diagnoses.ts` / `diagnosis-repository.ts`
  - 反馈支持 `pointId`。

## 前端

- `apps/web/src/api/resources.ts`
  - 新增观点卡片、域状态、实体属性、身份/关系中文标签；`nextSteps` 改为链接数组；反馈支持 `pointId`。

- `apps/web/src/views/diagnose/composables/useDiagnosis.ts`
  - 新增 `pointFeedback` 与 `ratePoint`。

- `apps/web/src/views/diagnose/components/PointCard.vue`（新增）
  - 观点摘要、来源身份、关系标签、来源链接、复制观点、确认/误报。

- `apps/web/src/views/diagnose/index.vue`
  - 顶部理解反馈 + 7 域状态 + 未覆盖域。
  - 观点卡片主区（前 5 条）+ 查看更多折叠。
  - 矛盾观点两栏并列。
  - 未找到部分、动态待核实线索。
  - 实体/原子陈述/检测器收进折叠摘要。

## 踩坑

- `migrations.ts` 编辑时误删了 `CREATE TABLE IF NOT EXISTS diagnoses (`，已立即补回并追加 version 4。
- 英文问句 “Did Trump say…” 最初被识别为 `other`，补充英文正则后为 `statement`。
- 人民网/新华网最初被标成“一手文件”，改为仅 `gov.cn` 为一手文件。