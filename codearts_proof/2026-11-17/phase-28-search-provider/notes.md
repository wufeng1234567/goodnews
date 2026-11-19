# P3 实现记录（2026-11-17）

## 一、改动清单

### 新增

| 文件 | 作用 |
|---|---|
| `services/diagnosis/search-providers/types.ts` | `SearchProvider` 接口、`SearchChannel`、`SearchHit`、`PlannedQuery` |
| `services/diagnosis/search-providers/deepseek-tools.ts` | 官方 `/tools/search` |
| `services/diagnosis/search-providers/html-engines.ts` | 搜狗/Bing/DDG HTML |
| `services/diagnosis/search-providers/manual-links.ts` | 链路终点 |
| `services/diagnosis/search-providers/index.ts` | provider 解析、链式检索、缓存、可用性 |
| `services/llm/prompts/diagnosis-search-plan.ts` | 英文检索式生成提示词 |
| `tests/search-providers.test.ts` | 6 个用例 |

### 修改

| 文件 | 改动 |
|---|---|
| `services/diagnosis/pipeline/plan.ts` | 新增 `parsePlannedQueries` / `planQueries`，Plan 阶段写入 `ctx.queries` |
| `services/diagnosis/pipeline/search.ts` | 改为 provider 链 + 7 域映射，新增 `buildDomainQueries` |
| `services/diagnosis/domains.ts` | 删除 `runDefaultDomains` 等运行逻辑，导出 `DOMAINS` / `buildQuery` |
| `services/diagnosis/pipeline/types.ts` | `ctx.queries`；`StageDeps` 增加 `repo`（缓存需要） |
| `services/diagnosis/parser.ts` | `extractJson` 改为导出 |
| `services/llm/prompts/index.ts` | 注册 `diagnosis.search-plan` |
| `packages/contracts/src/capabilities.ts` | 新增 `search` 可选字段 |
| `api/routes/capabilities.ts` | 支持注入 `search()` |
| `app.ts` | 注入 provider 可用性 |
| `tests/diagnosis-pipeline.test.ts` | mock 从 `runDefaultDomains` 改为 `searchWithChain`，7 域断言 |
| `tests/api.test.ts` | capabilities 增加 search 断言 |

## 二、关键设计

### 1. 为什么保留 7 个 domain key

`DiagnosisDomainKey` 是契约枚举，前端有一整套中文映射。LLM 检索式按 `channel` 分组，再固定映射回 7 个 key：

```
official → gov_cn      media → bing_zh / bbc
wire     → reuters / ap    factcheck → fact_check
social   → youtube         general  → 任意未分配域
```

同 channel 多条检索式按 DOMAINS 顺序分配，reuters 与 ap 因此各拿一条 wire 检索式。

### 2. 为什么 site: 只加在官方与事实核查域

LLM 生成的检索式已经带语义，再叠加 `site:` 容易过窄；官方与事实核查域需要强约束，所以保留 site: 限定，且只在检索式本身不含 `site:` 时追加。

### 3. 缓存为什么存在 provider+query 级

同一次分析里 reuters/ap 共用同一条 wire 检索式，bing_zh/bbc 共用同一条 media 检索式。按 provider+query 缓存可以让第二条直接命中，真实链路里 3 行缓存对应 5 次有效检索。

### 4. 为什么 manual-links 是链路终点而不是第一个

`manual-links` 的 `isAvailable()` 永远 true，如果参与 `resolveProvider` 排序会永远命中它。所以 `resolveProvider` 显式排除它，只在 HTML 引擎也抛错时作为降级终点返回。

## 三、坑

1. **`DiagnosisRepository` 的方法名是 `getCache/setCache`，不是 `get/set`**：`SearchCache` 接口按实际方法名定义，避免 `as unknown as` 强转。
2. **`StageDeps` 原先没有 `repo`**：缓存需要 repository，把 `repo` 从 `PipelineDeps` 下沉到 `StageDeps`。
3. **旧 `SearchProvider` 类型冲突**：`search.ts` 的死代码已用同名类型，改名为 `LegacySearchProviderId` 并加注释。因此 `rg -l "SearchProvider"` 仍会列出 `search.ts`（子串匹配），实际新链路是 5 个文件。
4. **P2 测试的 mock 目标失效**：`runDefaultDomains` 被删后必须改 mock `searchWithChain`，否则测试会走真实网络。已改用 `vi.hoisted` 状态开关控制失败分支。
5. **外部格式化进程会 touch 文件**：多次出现“文件已被修改”导致 edit 失败，重新读取后再改即可。

## 四、给 P4/P5 的接口

- `searchWithChain` 已返回 `provider` 与 `cached`，前端「检索轨迹」可直接展示。
- `ctx.queries` 保留了 LLM 生成的检索式，P4 reviewer 可以据此检查「域覆盖是否不足」。
- `review` 阶段仍是占位，P4 在 `ctx` 上增加 `reviews` 并写入卡片。