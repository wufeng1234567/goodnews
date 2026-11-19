# AI 交互摘要（2026-11-17，P2）

## 决策

P2 的目标是「结构重构、行为不变」。因此采取三条约束：

1. 不改任何检索/摘要/文案逻辑，只做搬运与编排。
2. 新增的 `trace` 只存在于内存上下文，**不写入 `DiagnosisCard`**，避免契约变更。
3. `review` 阶段本阶段返回 `skipped` 占位，P4 再填实现。

## 执行步骤

1. 通读 `service.ts`（292 行），记录原有 13 步的顺序、超时、降级分支。
2. 抽出 `withTimeout` 到 `pipeline/timeout.ts`。
3. 定义 `pipeline/types.ts`：`StageName`、`StageStatus`、`StageTrace`、`StageResult`、`DiagnosisContext`、`StageDeps` / `PipelineDeps`、`Stage`。
4. 按阶段搬代码：
   - `normalize.ts`：trim、图片、时间冻结。
   - `plan.ts`：`fallbackParse` + `parseInput` + `inferEntityProfile` + `buildZhQuery` + `input_parse` detector。
   - `search.ts`：`modelConfig.resolve()` + `runDefaultDomains` + `source_retrieval` detector + domains/uncovered。
   - `fetch.ts`：关键词、URL 去重限 10、前 6 条 `fetchExcerpt`。
   - `align.ts`：`buildPoints` + evidence 映射（含 sourceTier）。
   - `review.ts`：占位 skipped。
   - `assemble.ts`：`buildTags` / `buildHeadline` / `buildUnderstanding` / `buildNotFound` / `buildNextSteps` + `image_reverse` / `context_sampling` detector + 卡片组装。
5. `run.ts`：固定顺序执行、记录 trace、最后 `repo.save`。
6. `service.ts` 缩成 24 行薄壳，构造函数签名不变，路由层零改动。

## 测试设计

- 阶段顺序断言：`DIAGNOSIS_STAGES.map(name)` 必须等于七阶段固定顺序。
- 端到端（mock）：`vi.mock` 掉 `domains.ts` 的 `runDefaultDomains` 与 `search.ts` 的 `fetchExcerpt`，用 `hasApiKey() = false` 的假 LLM 跑完整流程，断言 cards 落库一次、detectors 顺序、domains 数量、evidence 与 points 对齐、`trace` 未泄漏进卡片。
- 纯函数：`buildZhQuery` 的 time 过滤与 claim 兜底、`buildTags` 的 unverified / speech_attribution、`buildHeadline` 四种分支。

## 结果

- 新增 8 个 pipeline 用例，全量 19 文件 / 122 用例通过。
- 真实链路：7 域全部走官方搜索，产出 8 条观点 + 8 条证据，detectors 顺序与旧实现一致，耗时约 15s。
- lint 仅剩 3 个既有前端问题（1 error + 2 warnings），与 P2 无关。
## 独立只读复核（P2 完成后）

派只读子代理对照 `git show HEAD:...service.ts` 与新版逐项比对。结论：detectors / 超时 / 降级分支 / 三个辅助函数 / evidence 映射 / 卡片 20 个字段全部一致，无循环依赖，无类型断言滥用，错误传播未变。

同时指出 3 个真实问题：

1. **`pnpm typecheck` 会红**：`diagnosis-pipeline.test.ts` 里 `card.detectors[0].status` 在 `noUncheckedIndexedAccess` 下报 TS2532。原因是我上一次跑 typecheck 早于写测试文件。
2. **两处 `durationMs` 语义偏移**：`plan` 阶段把 `inferEntityProfile` 计入了 `input_parse` 耗时；`search` 阶段把 `modelConfig.resolve()` 计入了检索耗时。旧实现都不包含。
3. **`trace` 是只写不读的死数据**：没有日志出口，review 阶段的 warning 直接丢弃。

修复：

- 测试索引改为 `card.detectors[0]?.status`。
- `detectors.push` 挪到 `inferEntityProfile` 之前；`started` 挪到 `config.resolve()` 之后。
- `PipelineDeps` 增加可选 `onStage` 回调，trace 有了真实出口，测试用它断言七阶段顺序。
- 顺带把 `getPrompt` 里多余的 `as PromptSpec | undefined` 换成 `id in PROMPTS` 守卫。

复核还建议补降级/错误分支测试，已补 4 条：检索失败仍产出卡片、摘录失败保留原 snippet、观点生成抛错时不落库、retrieval 文案与 `searchLinks === nextSteps`。

复核提到的「提示词英文化」属于 P1 已确认的行为变更，不是 P2 引入，不需回退。