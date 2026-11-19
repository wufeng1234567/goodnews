# 验证记录（2026-11-19，phase-57）

## 1. 可核查性分类（真实后端 3100）

请求：

```json
{"text":"学校负责人说蓝桥杯不在教育部白名单了，所以学校不再报销报名费。这是真的吗？教育部白名单里现在还有蓝桥杯吗？"}
```

响应摘要：

```
status 200
headline: 找到 3 条观点，但未见一手来源，建议继续核实
claims:
 学校负责人说蓝桥杯不在教育部白名单了  → attributed_statement（scope: 学校）
 学校不再报销报名费                    → internal_policy（scope: 学校）
 教育部白名单里现在还有蓝桥杯吗         → public_fact（scope: 教育部）
detectors: input_parse=ok, source_retrieval=ok（已检索 2 域，成功 1 域）
notFound:
  - 有 1 条属于学校的内部规定，公开检索无法确认，需要你提供正式文件、通知或负责人引用的依据
  - 审查员另外补充了 3 条来源，已计入证据列表，请核对原文
evidence: 6  reviewer: 3
```

## 2. 审查结果回灌

上面同一次响应中：

- `evidence` 共 6 条，其中 3 条 `origin: 'reviewer'`；
- `notFound` 明确写出「审查员另外补充了 3 条来源」；
- 工具返回给主模型的 `diagnosis_card` 包含这些证据，可直接引用。

## 3. 追问复用（pipeline 级）

```
✓ diagnosis evidence reuse > reuses previous evidence when the same claim is asked again
```

断言内容：

- 第二次检索次数与第一次相同（未发起新检索）；
- `source_retrieval` 状态为 `skipped`；
- 新卡片证据中存在 `origin: 'previous'`；
- headline 含「复用上一轮」。

## 4. 类型检查

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

## 5. 单元测试

```
$ pnpm exec vitest run
Test Files  35 passed (35)
     Tests  232 passed (232)
```

新增 `apps/server/tests/diagnosis-verifiability.test.ts`（10 条）：

```
✓ claim verifiability > keeps the label and scope returned by the model
✓ claim verifiability > still accepts the legacy string claim format
✓ claim verifiability > drops unknown verifiability labels instead of trusting them
✓ findReusedClaims > matches the same claim across turns
✓ findReusedClaims > ignores short or unrelated claims
✓ findReusedClaims > does not reuse the same previous claim twice
✓ buildHeadline > explains internal policies when nothing was retrieved
✓ buildHeadline > reports reused evidence when points are empty
✓ buildHeadline > reports reviewer supplements when points are empty
✓ diagnosis snapshot > loads the latest card for the same session
```

## 6. Lint

```
$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

两条为改动前已存在的 warning（`CollapsibleCard.vue`、`MarkdownBody.vue`）。

## 7. 构建

```
$ pnpm build
apps/web build: ✓ built in 2.78s
apps/web build: Done
```

## 8. Agent 路径端到端（真实会话，非单测）

同一 `sessionId` 连续发两次相似的核查请求：

```
FIRST  sid=79f8d62d-3178-443d-b7bf-9816fcdda6a5
  headline: 找到 6 条观点，但未见一手来源，建议继续核实
  evidence: 12   previous: 0   retrieval: ok

SECOND sid=79f8d62d-3178-443d-b7bf-9816fcdda6a5
  headline: 本次未检索到新观点，复用上一轮 12 条证据，需核对原文
  evidence: 12   previous: 12  retrieval: skipped
```

结论：`ctx.sessionId` 已由 `analyze_information` 透传到 pipeline，第二次没有重新检索，12 条旧证据以 `origin: 'previous'` 进入新卡片。

## 9. 前端渲染（截图）

`codearts_proof/2026-11-19/phase-57-llm-verifiability-and-reuse/screenshots/reuse-card.png`

通过 headless Chrome + CDP 打开 5173、点击目标会话、滚动到卡片后截取。对截图做 OCR 复核，确认页面实际显示：

```
本次未检索到新观点，复用上一轮 12 条证据，需核对原文
观点 0 条 · 来源 12 条 · 复用上一轮 12 条
```

同屏还验证了热榜空态：`当前热搜没有与「新能源汽车产量 国家统计局」相关的内容，已隐藏无关条目`。

## 10. 仍未覆盖

- 截图未包含账号或联系方式；左侧历史列表保留了其他会话标题，若用于对外材料需再裁剪。
- `questionSimilarity` 阈值 0.45 是经验值，极端改写可能不命中，此时会重新检索而非复用。