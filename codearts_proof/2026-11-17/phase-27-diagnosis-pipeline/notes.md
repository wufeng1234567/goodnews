# P2 实现记录（2026-11-17）

## 一、目标结构

```
apps/server/src/services/diagnosis/
├─ service.ts            # 24 行薄壳，构造签名不变
├─ pipeline/
│  ├─ types.ts           # 阶段类型与上下文
│  ├─ timeout.ts         # withTimeout（从 service.ts 抽出）
│  ├─ normalize.ts       # 1 输入归一化
│  ├─ plan.ts            # 2 解析 + 画像 + 检索式
│  ├─ search.ts          # 3 多域检索
│  ├─ fetch.ts           # 4 去重 + 正文摘录
│  ├─ align.ts           # 5 观点 + 证据对位
│  ├─ review.ts          # 6 专家审查（P2 占位 skipped）
│  ├─ assemble.ts        # 7 标签/结论/线索 + 组装卡片
│  └─ run.ts             # 编排器 + trace
├─ parser.ts / profile.ts / domains.ts / points.ts / search.ts / deepseek-search.ts   # 原样保留
```

## 二、行为对齐核对表

| 原 `service.ts` 行为 | 新位置 | 是否一致 |
|---|---|---|
| `text.trim()`、`imageUrls ?? []`、`new Date()` 冻结 | `normalize` | 一致 |
| 无 Key → `fallbackParse` + `degraded` + 「模型未配置，已使用规则抽取」 | `plan` | 一致 |
| 解析超时 20s → `degraded` + 错误文案 | `plan` | 一致 |
| `inferEntityProfile(text, entities)` | `plan` | 一致 |
| `buildZhQuery`（time 实体过滤、intent 拼接、claim 兜底） | `plan` | 一致 |
| `input_parse` detector 先入数组 | `plan` | 一致 |
| `modelConfig.resolve()` 在 profile 之后 | `search` | 一致（顺序在 plan 之后） |
| 检索总超时 60s；okCount>0 → ok，否则 degraded；异常 → failed | `search` | 一致 |
| `toDomainStatuses` / `uncoveredDomains` | `search` | 一致 |
| 关键词最多 5 个，无实体时取 claim 前 30 字 | `fetch` | 一致 |
| URL 去重、最多 10 条、前 6 条抓正文、单条 8s、失败忽略 | `fetch` | 一致 |
| `buildPoints` 20s 超时（异常向上抛） | `align` | 一致 |
| evidence 映射（claimId 取首条 claim、sourceTier 三分支） | `align` | 一致 |
| `buildTags` / `buildUnderstanding` / `buildNotFound` / `buildNextSteps` | `assemble` | 一致 |
| `image_reverse` / `context_sampling` detector 在 assemble 阶段末尾 | `assemble` | 一致 |
| `headline` 三分支、`needsHumanReview: true`、`searchLinks === nextSteps` | `assemble` | 一致 |
| `repo.save(card)` | `run` | 一致 |

## 三、有意引入的两处微小差异

1. **`search` 阶段新增前置守卫**：若 `plan` 未产出 query/profile，直接返回 `failed` 并跳过检索，不再用非空断言。正常路径不会触发。
2. **`fetch` 阶段返回 `degraded`（0 条结果时）**：仅影响 trace，不影响卡片。

## 四、为什么 trace 不进卡片

`DiagnosisCard` 是前后端共享契约，新增字段要考虑旧数据反序列化与前端渲染。P2 的目标是「重构」，所以 trace 只留在 `DiagnosisContext` 内，后续若要暴露可加独立接口或可选字段。

## 五、踩坑

1. **`vi.mock` 工厂里不能用 `import()` 类型注解**：ESLint `@typescript-eslint/consistent-type-imports` 报 `import() type annotations are forbidden`。改为 `import type * as X from '...'` 再用 `typeof X`。
2. **`ctx.query` 可选字段在闭包中收窄失效**：`runDefaultDomains(ctx.query ?? '', ctx.profile!, ...)` 需要非空断言。改成先取局部变量 `const query = ctx.query`，再做守卫，闭包内使用局部变量。
3. **快照测试不能替代行为对比**：检索结果本身随网页排名变化，无法对整卡做 golden 快照。改为「结构断言 + 真实链路人工核对」，见 manual-check。
4. **`pnpm --filter @goodnews/server exec vitest` 仍不可用**：必须在仓库根执行。

## 七、复核发现与修复

独立只读子代理用 `git show HEAD:...service.ts` 与新版逐项比对，确认主体一致，并指出三处需要修：

| 问题 | 位置 | 修复 |
|---|---|---|
| `durationMs` 把画像推断算进 `input_parse` | `pipeline/plan.ts` | `detectors.push` 移到 `inferEntityProfile` 之前 |
| `durationMs` 把 `modelConfig.resolve()` 算进检索 | `pipeline/search.ts` | `started` 移到 `config.resolve()` 之后 |
| 测试文件 TS2532 导致 `pnpm typecheck` 红 | `tests/diagnosis-pipeline.test.ts` | `detectors[0]?.status` |
| trace 无出口 | `pipeline/types.ts`、`run.ts` | `PipelineDeps.onStage?` 回调 |
| `getPrompt` 多余断言 | `services/llm/prompts/index.ts` | 改 `id in PROMPTS` 守卫 |

复核还指出 `search` / `fetch` / `assemble` 新增了旧版没有的防御分支。这些分支在正常路径不可达，保留：它们把「阶段产物缺失」从隐式 `undefined` 崩溃变成显式错误，属于拆分后必要的防呆。已在「行为对齐核对表」中注明。

## 八、给 P3 的接口

- `search` 阶段内部目前直接调 `runDefaultDomains`。P3 把它替换成 `SearchProvider` 链时，只需改 `search.ts` 一个文件。
- `plan.ts` 已导出 `buildZhQuery`，P3 增加 LLM 检索式生成时可与之共存（失败回退到 `buildZhQuery`）。
- `review.ts` 已是独立阶段，P4 在此接入 reviewer 并把结果写进 `ctx`。