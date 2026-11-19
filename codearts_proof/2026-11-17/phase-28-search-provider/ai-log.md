# AI 交互摘要（2026-11-17，P3）

## 第 1 轮：核对引用

- `runDefaultDomains` 只被 `pipeline/search.ts` 与 P2 测试引用，可以整体替换。
- `capabilitiesRoutes` 只在 `app.ts:111` 调用，改签名影响面小。
- 发现命名冲突：`diagnosis/search.ts:274` 已有 `export type SearchProvider = 'deepseek-search' | 'html' | 'none'`，属于死代码 `searchPrimarySources`。新接口沿用 `SearchProvider`，旧类型改名为 `LegacySearchProviderId` 并加注释。

## 第 2 轮：provider 链

新增：

```
services/diagnosis/search-providers/
├─ types.ts          SearchProvider 接口 / SearchChannel / SearchHit / PlannedQuery
├─ deepseek-tools.ts 官方 /tools/search（需 sk- Key）
├─ html-engines.ts   搜狗/Bing/DDG HTML 抓取（无需 Key）
├─ manual-links.ts   链路终点，不发起请求
└─ index.ts          resolveProvider / searchWithChain / 缓存 / 可用性
```

链式规则：

1. `resolveProvider(config)` 选第一个可用的非 manual provider；
2. 命中 `search_cache` 直接返回 `cached: true`；
3. 官方 provider 抛错 → 降级 HTML 引擎；
4. HTML 也抛错 → 返回 `manual-links` + 空结果，由上层标 `empty`。

缓存 key 为 `search:v1:{provider}:{query}`，TTL 1 小时。

## 第 3 轮：LLM 检索式

- 新增英文提示词 `diagnosis.search-plan`，输出 `{"queries":[{text,language,channel}]}`，3–6 条。
- `parsePlannedQueries()` 做严格校验：非对象 / queries 非数组 / text 为空 → 返回空数组；未知 channel → `general`；未知 language → `zh`；最多 6 条。
- `planQueries()` 在无 Key 或模型异常时返回空数组，Plan 阶段标记 warning「未生成 LLM 检索式，已回退到规则检索式」。
- `buildDomainQueries()` 按 channel 把检索式分配给 7 个域，同 channel 多条按顺序分配，不够时回退 `buildQuery()`。
- 只有 `gov_cn` / `fact_check` 追加 `site:` 限定。

## 第 4 轮：search 阶段重写

- 删除 `domains.ts` 里的 `runDefaultDomains` / `runDeepSeekDomain` / `runHtmlDomain`，只保留域定义、`buildQuery`、状态映射。
- `pipeline/search.ts` 对 7 个域并行执行 `searchWithChain`，单域沿用 12–15s 超时，总超时 60s。
- 单域失败只影响该域，整体状态按「成功域数 > 0 → ok，否则 degraded」判定。

## 第 5 轮：capabilities

- 契约新增 `searchProviderCapabilitySchema` / `searchCapabilitySchema`，`capabilitiesResponseSchema.search` 为**可选字段**。
- 路由通过 `deps.search()` 注入，`app.ts` 里用 `modelConfig.resolve()` 计算可用性与 activeProvider。
- `api.test.ts` 断言三个 provider 的 id、deepseek-tools 在本地网关 Key 下不可用、activeProvider 为 html-engines。

## 第 6 轮：验证

- `pnpm exec vitest run`：20 文件 / 136 用例通过（P2 末 126，新增 10）。
- 真实链路（临时测试，跑完删除）：5 个域返回结果、8 条观点、`search_cache` 写入 3 行（reuters/ap 共用 wire 检索式、bing_zh/bbc 共用 media 检索式，说明缓存按 provider+query 生效），耗时 15s。
- `pnpm lint` 仍只有 3 个既有前端问题。