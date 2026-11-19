# 实现记录（2026-11-19，phase-57）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `packages/contracts/src/diagnosis.ts` | 新增 `DiagnosisVerifiability`、`DiagnosisClaim.verifiability/scope`、`DiagnosisEvidenceOrigin`、`DiagnosisEvidence.origin` |
| `apps/server/src/services/llm/prompts/diagnosis-parse.ts` | claims 改为对象数组，新增语义分类规则（全英文） |
| `apps/server/src/services/diagnosis/parser.ts` | 兼容字符串/对象 claim；非法标签丢弃 |
| `apps/server/src/services/diagnosis/pipeline/plan.ts` | 过滤内部规定的检索式；`questionSimilarity` / `isSameQuestion` 判定同一问题；逐条 `findReusedClaims` 兜底 |
| `apps/server/src/services/diagnosis/pipeline/search.ts` | 全部为内部规定或全部命中复用时不检索，`status: 'skipped'` |
| `apps/server/src/services/diagnosis/pipeline/align.ts` | 按 `claimIndex` 归属；整题复用时克隆上一轮全部证据并标记 `previous` |
| `apps/server/src/services/diagnosis/pipeline/review.ts` | `collectSupplementary` 收集审查员命中；review 结束并入证据；payload 带 verifiability |
| `apps/server/src/services/diagnosis/pipeline/assemble.ts` | headline 支持内部规定 / 审查员补充 / 复用三种情况；notFound 说明 |
| `apps/server/src/services/diagnosis/pipeline/types.ts` | `supplementaryEvidence`、`previousCard`、`reusedClaimIds`、`reuseAllEvidence` |
| `apps/server/src/services/diagnosis/pipeline/run.ts` | `sessionId` 选项；加载/保存快照 |
| `apps/server/src/infra/db/migrations.ts` | 迁移 v7 `diagnosis_snapshots` |
| `apps/server/src/infra/db/repositories/diagnosis-repository.ts` | `saveSnapshot` / `loadLatestSnapshot` |
| `apps/server/src/agent/tools.ts` | `analyze_information` 传入 `sessionId` |
| `apps/server/src/services/llm/prompts/reviewer-*.ts` | 内部规定不索要公开来源 |
| `apps/web/src/api/resources.ts` | 前端 claim / evidence 类型补字段 |
| `apps/web/src/views/diagnose/components/DiagnosisTracePanel.vue` | 陈述后显示可核查性标签 |
| `apps/web/src/views/chat/components/BlockRenderer.vue` | 卡片显示「含审查员补充 / 复用上一轮」 |
| `apps/server/tests/diagnosis-verifiability.test.ts` | 新增 10 条 |
| `apps/server/tests/diagnosis-reuse.test.ts` | 新增 2 条：pipeline 级复用、同题相似度判定 |

## 二、关键设计

### 为什么分类放在解析阶段

可核查性决定「要不要检索」，必须在 plan 之前产出。放在解析提示词里，一次调用同时得到实体、陈述和标签，不额外增加 LLM 请求。

### 为什么不能只过滤检索式

`buildDomainQueries` 在没有可用检索式时会回退到 `buildQuery(domain, profile, zhQuery)`，仍然会发请求。所以必须在 search 阶段判断「全部陈述都不可检索 / 都可复用」，直接跳过整个阶段。

### 复用匹配为什么不用 LLM

追问场景高频且需要快，先用两条确定性规则：

1. 整题相似度：本轮全文与上一轮 `inputText` 的中文 2-gram Jaccard ≥ 0.45，视为同一问题，复用上一轮全部证据；
2. 逐条匹配：归一化后相等或包含，作为整题判定失败时的兜底。

真实会话中模型每次解析出的 claim 措辞会变（「请给出国家统计局的原始来源」vs「需要国家统计局（stats.gov.cn）的原始发布」），只按 claim 逐条匹配会漏。

## 三、坑与修复

1. **提示词全英文测试失败**
   - 在英文 prompt 里写了中文示例（「学校 / 公司」）；
   - `prompts.test.ts` 检测到非英文字符；改为英文描述 `"the school", "the company"`。
2. **`SearchHit` 与 provider hit 类型不一致**
   - `collectSupplementary` 一开始要求必填 `sourceTier`，但 provider 返回的 hit 没有该字段，typecheck 失败；
   - 改为可选，缺失时按 `other` 处理。
3. **复用测试里 `buildPoints` mock 总是返回观点**
   - 第二次跳过检索后 hits 为空，mock 仍返回 1 条观点，导致既没有复用分支也断言不到 headline；
   - mock 改为「hits 为空时返回空 points」。
4. **逐条 claim 匹配在真实会话失效**
   - 同一问题的两次解析措辞不同，`findReusedClaims` 只命中 1/2 条，`reusedClaimIds.size < claims.length`，检索照常进行；
   - 改为整题相似度判定，命中后 `reuseAllEvidence = true`，align 直接克隆上一轮全部证据。
5. **诊断 API 不传 sessionId**
   - `/diagnoses` 路由没有会话概念，复用只在 Agent 路径生效；
   - 已通过 Agent 路径真实会话验证（见 manual-check 第 8 节）。

## 四、验证

- 全量：35 个测试文件 / 233 条用例通过；
- 端到端：分类结果、审查员补充、同会话追问复用均已实测（见 manual-check）；
- 前端截图：`screenshots/reuse-card.png`，OCR 复核确认显示「复用上一轮 12 条」；
- `pnpm lint` 0 error（2 条既有 warning）；
- `pnpm build` 成功。