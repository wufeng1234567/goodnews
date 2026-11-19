# 验证记录（2026-11-19，phase-47）

## 1. 单元测试

```
$ pnpm exec vitest run apps/server/tests/diagnosis-pipeline.test.ts --reporter=dot
 ✓ apps/server/tests/diagnosis-pipeline.test.ts (30 tests)
```

新增：

- `parses and bounds claimIndex`：输入 5 条检索式，claimIndex 分别为 `0`、`"1"`、`-1`、`1.5`、`1e9`，输出 `[0, 1, undefined, undefined, undefined]`；
- `carries claimIndex into the domain query`：`buildDomainQueries(..., domainsForTopic('education'))` 的 `edu_official` 项带 `claimIndex: 0`。

## 2. 子代理复核

只读复核确认链路完整，并指出 3 个真实问题（claimIndex 与 claims 不同源、缺上界、前端 null 防御），已全部修复。

已记录的未修取舍：

- URL 去重把一条命中压成单个 claimIndex；
- 同 channel 溢出的检索式被丢弃；
- 观点截断 8 条。

## 3. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  25 passed (25)
      Tests  180 passed (180)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.41s
apps/web build: Done
exit=0
```

## 4. 需要人工确认

用含两条陈述的问题（如「蓝桥杯是否在教育部白皮书里 / 教育部是否报销」）重跑，观点卡应出现「陈述 #1」「陈述 #2」标注，且编号不超过原子陈述数量。

## 5. 变更清单

```
M  packages/contracts/src/diagnosis.ts
M  apps/server/src/services/diagnosis/{domains,points}.ts
M  apps/server/src/services/diagnosis/search-providers/types.ts
M  apps/server/src/services/diagnosis/pipeline/{plan,search}.ts
M  apps/server/src/services/llm/prompts/diagnosis-search-plan.ts
M  apps/server/tests/{diagnosis-pipeline.test.ts,__snapshots__/prompts.test.ts.snap}
M  apps/web/src/api/resources.ts
M  apps/web/src/views/diagnose/components/PointCard.vue
?? codearts_proof/2026-11-19/phase-47-multi-claim-attribution/
```

未提交 commit。