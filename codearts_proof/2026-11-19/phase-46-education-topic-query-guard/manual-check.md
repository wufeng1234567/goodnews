# 验证记录（2026-11-19，phase-46）

## 1. 新增测试

```
$ pnpm exec vitest run apps/server/tests/diagnosis-pipeline.test.ts --reporter=dot
 ✓ apps/server/tests/diagnosis-pipeline.test.ts (28 tests)
```

两条新用例：

- `detects the education topic and uses official education domains`
  - `detectTopic('蓝桥杯是否在教育部的白皮书里面 教育部是否给报销') === 'education'`
  - `domainsForTopic('education')` 含 `edu_official`，不含 `reuters`、`ap`
- `drops queries that never mention the entity`
  - 输入 `蓝 字 含义`、`蓝色 象征`、`蓝桥杯 教育部 白名单`、`Lanqiao Cup official`
  - 输出只剩后两条

## 2. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  25 passed (25)
      Tests  178 passed (178)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 4.53s
apps/web build: Done
exit=0
```

## 3. 需要人工确认

用「蓝桥杯是否在教育部的白皮书里面 教育部是否给报销」重跑，检查：

- 检索轨迹应出现「教育部与高校官网」，不再出现 Reuters / AP / YouTube；
- 不应再出现「蓝 字 含义」「蓝色 象征」这类检索式；
- 回答里不应出现「教育部不报销任何竞赛费用」这种无来源绝对断言；
- 专家审查卡片副标题应显示「N 条阻断 · M 条警告」。

## 4. 变更清单

```
M  packages/contracts/src/diagnosis.ts
M  apps/server/src/services/diagnosis/profile.ts
M  apps/server/src/services/diagnosis/domains.ts
M  apps/server/src/services/diagnosis/pipeline/{search,plan}.ts
M  apps/server/src/services/llm/prompts/{agent,diagnosis-search-plan}.ts
M  apps/server/tests/diagnosis-pipeline.test.ts
M  apps/server/tests/__snapshots__/prompts.test.ts.snap
M  apps/web/src/api/resources.ts
M  apps/web/src/views/diagnose/components/DiagnosisReviewPanel.vue
?? codearts_proof/2026-11-19/phase-46-education-topic-query-guard/
```

未提交 commit。