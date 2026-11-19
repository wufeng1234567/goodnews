# 验证记录（2026-11-17，P4）

## 1. 验收项 5：三路审查 + 开关 + 单路降级

```
$ pnpm exec vitest run apps/server/tests/diagnosis-pipeline.test.ts --reporter=dot
 ✓ apps/server/tests/diagnosis-pipeline.test.ts (20 tests)
```

其中 review 相关 4 条：

```
 ✓ expert review > registers exactly three reviewers
 ✓ expert review > parses findings and drops invalid entries
 ✓ expert review > runs all reviewers and marks the failing one as degraded
 ✓ expert review > skips the whole stage when DIAGNOSIS_REVIEW=off
```

「单 reviewer 失败」用例的模拟方式：mock LLM 在 system prompt 含 `red-team critic` 时抛错，断言 `redteam.degraded === true`、其余 2 个 `degraded === false`、卡片仍正常返回。

「关掉开关」用例：设置 `process.env.DIAGNOSIS_REVIEW = 'off'`，断言 `card.reviews` 为空数组、`card.points.length > 0`、卡片仍落库。

## 2. 验收项 7：前端折叠区与行数

```
$ wc -l apps/web/src/views/diagnose/index.vue
611 apps/web/src/views/diagnose/index.vue
```

```
$ grep -n "showAllPoints\|visiblePoints\|pointsCopyText\|hiddenCount\|more-btn\|folded__\|detectors-list" apps/web/src/views/diagnose/index.vue
（无输出）
```

新增组件：

- `components/PointList.vue`
- `components/DiagnosisTracePanel.vue`（复用 `CollapsibleCard`，`default-open=false`）
- `components/DiagnosisReviewPanel.vue`（复用 `CollapsibleCard`，`default-open=true`）

## 3. 验收项 8：四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done

$ pnpm exec vitest run --reporter=dot
 Test Files  20 passed (20)
      Tests  140 passed (140)

$ pnpm build
apps/server build: Done
apps/web build: ✓ built in 2.52s
apps/web build: Done

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

`pnpm lint` 退出码为 0（仅 warning，无 error）。两条 warning 均为既有问题：`CollapsibleCard.vue` 的 `subtitle` 默认值、`MarkdownBody.vue` 的 `v-html`。

## 4. 验收项 9：真实链路

```
[p4] {
  "points": 8,
  "reviews": [
    { "id": "evidence",    "degraded": false, "findings": 7, "ms": 10565,
      "first": "摘要称“最高降50个基点”“本月起”，摘录仅说多家中小银行发布调整通告，未提50个基点" },
    { "id": "attribution", "degraded": false, "findings": 5, "ms": 21181,
      "first": "“有消息称”未指明消息来源，无法判断是谁说的。" },
    { "id": "redteam",     "degraded": false, "findings": 5, "ms": 6530,
      "first": "全部检索均为历史背景，无任何一手公告证实“某机构下周宣布降50个基点”，结论不应默认传闻成立" }
  ]
}
 ✓ 30722ms
```

结论：三路 reviewer 全部返回，findings 内容与输入强相关；总耗时 30.7s，低于 120s 上限；attribution 21.2s 接近 25s 超时边界，已记入 notes 的已知边界。

补充一次完整证据（同时打印 domains 与 reviews，临时脚本跑完删除）：

```
[live] {
  "domains": [
    "gov_cn:ok:6", "bing_zh:ok:6", "reuters:ok:6", "ap:ok:6",
    "bbc:ok:6", "youtube:empty:0", "fact_check:empty:0"
  ],
  "okDomains": 5,
  "points": 8,
  "reviews": [
    "evidence:false:4:13979ms",
    "attribution:false:5:10252ms",
    "redteam:false:4:18140ms"
  ]
}
 ✓ 27661ms
```

该输出同时满足验收 9 的三个条件：`domains` 中 5 个 ok（≥1）、`points` 为 8（≥1）、`reviews` 三条且都带 degraded 与耗时。

## 5. 变更清单

```
M  packages/contracts/src/diagnosis.ts
M  apps/server/src/services/llm/prompts/index.ts
M  apps/server/src/services/diagnosis/pipeline/{review,types,assemble}.ts
M  apps/web/src/api/resources.ts
M  apps/web/src/views/diagnose/index.vue
M  apps/server/tests/diagnosis-pipeline.test.ts
?? apps/server/src/services/llm/prompts/reviewer-*.ts
?? apps/web/src/views/diagnose/components/{PointList,DiagnosisTracePanel,DiagnosisReviewPanel}.vue
?? codearts_proof/2026-11-17/phase-29-expert-review/
```

未提交 commit（`/goal` 模式不自动 commit）。