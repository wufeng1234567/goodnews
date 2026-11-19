# 实现记录（2026-11-19，phase-46）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `packages/contracts/src/diagnosis.ts` | `DiagnosisTopic` 加 `education`；`DiagnosisDomainKey` 加 `edu_official` |
| `apps/server/src/services/diagnosis/profile.ts` | 新增教育关键词与 `detectTopic` 分支 |
| `apps/server/src/services/diagnosis/domains.ts` | 新增 `edu_official` 域；`fact_check` 支持 education |
| `apps/server/src/services/diagnosis/pipeline/search.ts` | `TOPIC_LABELS` 加「教育」 |
| `apps/server/src/services/llm/prompts/diagnosis-search-plan.ts` | 禁止拆词/扩写词义 |
| `apps/server/src/services/llm/prompts/agent.ts` | 禁止无来源绝对断言 |
| `apps/server/src/services/diagnosis/pipeline/plan.ts` | 新增 `filterQueriesByEntities` 并在写回前调用 |
| `apps/web/src/views/diagnose/components/DiagnosisReviewPanel.vue` | 副标题加阻断/警告统计 |
| `apps/web/src/api/resources.ts` | 前端 `topic` 同步 education |
| `apps/server/tests/diagnosis-pipeline.test.ts` | 新增 2 条用例；快照更新 |

## 二、education 域集合

| 域 | 说明 |
|---|---|
| edu_official | 教育部、edu.cn 高校、gov.cn，强制 site |
| bing_zh | 中文通用 |
| fact_check | 事实核查 |
| bbc | 国际媒体报道 |

不包含 Reuters / AP / YouTube，避免继续跑无关域。

## 三、实体保护为什么放在 plan 阶段而不是 prompt 里

prompt 只能降低概率，不能保证。`filterQueriesByEntities` 是确定性兜底：

- prompt 负责让模型不生成垃圾检索式；
- 过滤器负责在模型仍然生成时把它们挡掉；
- 两者都失效时回退到规则检索式（实体名 + 领域意图词）。

## 四、为什么英文 query 不参与实体过滤

中文实体在英文检索式里不会原样出现（例如「蓝桥杯」→ `Lanqiao Cup`）。如果按中文实体名过滤，会误杀所有英文检索式。当前策略是英文 query 直接保留，由 LLM 自己保证相关性。

## 五、坑

1. **契约 dist 未更新**：新增 `education` / `edu_official` 后，必须先 `pnpm --filter @goodnews/contracts build`，否则 server tsc 报类型不存在。
2. **prompt 不能写中文示例**：`prompts.test.ts` 会检查 CJK，示例只能用英文描述。
3. **外部格式化进程反复 touch 文件**：多次 edit 报「文件已被修改」，重新 read 后重试。
4. **测试文本的 topic 变化**：新增 education 分支后，含「白皮书/竞赛」的文本会走新分支，原有断言需检查。

## 六、后续阶段

- P2：`analyze_information` 多 claim 拆分、分别检索与标注；
- P3：图片上传 / 粘贴 / 预览缩放；
- P4：Word/PDF/MD 解析与内嵌图片；
- P5：会话级文件索引与复用；
- P6：组件抽象与工程化收口。