# 验证记录（2026-11-17，phase-34）

## 1. topic 识别与域过滤

```
$ pnpm exec vitest run apps/server/tests/diagnosis-pipeline.test.ts --reporter=verbose
 ✓ search planning > detects health topic and skips government and wire domains
 ✓ search planning > detects finance and tech topics
 ✓ search planning > maps planned queries to the topic domains
```

断言内容：

- `detectTopic('每天喝三杯咖啡能延寿十年。') === 'health'`
- `domainsForTopic('health')` 含 `academic`、`health_official`，不含 `gov_cn`、`reuters`
- `detectTopic('央行宣布下调存款利率 50 个基点') === 'finance'`
- `detectTopic('2025 年中国新能源汽车产量达到 1600 万辆') === 'tech'`

## 2. 域数量变化

原固定 7 域，现按领域：

| 领域 | 域数 | 域 |
|---|---|---|
| health | 5 | health_official, academic, bing_zh, bbc, fact_check |
| science | 6 | academic, bing_zh, reuters, ap, bbc, fact_check |
| tech | 4 | bing_zh, reuters, ap, bbc |
| finance | 5 | bing_zh, reuters, ap, bbc, fact_check |
| policy | 6 | gov_cn, bing_zh, reuters, ap, bbc, fact_check |
| general | 6 | bing_zh, reuters, ap, bbc, youtube, fact_check |

科技类用例的实时进度从「正在并行检索 7 个来源域」变为「正在并行检索 4 个科技类来源域（0/4）」。

## 3. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  22 passed (22)
      Tests  154 passed (154)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.31s
apps/web build: Done
exit=0
```

## 4. 需要人工确认

用「每天喝三杯咖啡能延寿十年」重跑，检索轨迹里应出现：

- 卫生健康机构（who.int / nhc.gov.cn / cdc.gov）
- 医学与学术文献（pubmed / nature / lancet / nejm）
- Bing 中文、BBC、事实核查机构

不应再出现「中国政府网/人民网/新华网」，也不应出现 Reuters / AP。

## 5. 变更清单

```
M  packages/contracts/src/diagnosis.ts
M  apps/server/src/services/diagnosis/profile.ts
M  apps/server/src/services/diagnosis/domains.ts
M  apps/server/src/services/diagnosis/pipeline/{plan,search}.ts
M  apps/server/src/services/diagnosis/search-providers/types.ts
M  apps/server/src/services/llm/prompts/diagnosis-search-plan.ts
M  apps/web/src/api/resources.ts
M  apps/server/tests/diagnosis-pipeline.test.ts
M  apps/server/tests/__snapshots__/prompts.test.ts.snap
?? codearts_proof/2026-11-17/phase-34-topic-domains/
```

未提交 commit（`/goal` 规范）。