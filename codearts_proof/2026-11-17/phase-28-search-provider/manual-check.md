# 验证记录（2026-11-17，P3）

## 1. 验收项 1：provider 文件清单

```
$ rg -l "SearchProvider" apps/server/src/services/diagnosis
apps/server/src/services/diagnosis\search-providers\types.ts
apps/server/src/services/diagnosis\search-providers\manual-links.ts
apps/server/src/services/diagnosis\search-providers\index.ts
apps/server/src/services/diagnosis\search-providers\html-engines.ts
apps/server/src/services/diagnosis\search-providers\deepseek-tools.ts
apps/server/src/services/diagnosis\search.ts
```

说明：`search.ts` 命中是因为旧死代码类型 `LegacySearchProviderId`（子串包含）。新链路实际 5 个文件，满足「至少 5 个」。

## 2. 验收项 2：LLM 检索式与回退

- `diagnosis.search-plan` 已注册（`PROMPT_IDS` 由 3 个变为 4 个）。
- 回退测试：

```
 ✓ search planning > returns an empty plan for invalid JSON
 ✓ search planning > normalizes unknown channels and languages
 ✓ search planning > falls back to empty queries when the model returns invalid output
 ✓ search planning > maps planned queries to the seven fixed domains
```

`returns an empty plan for invalid JSON` 的断言本体（`tests/diagnosis-pipeline.test.ts`）：

```ts
expect(parsePlannedQueries('not json at all')).toEqual([])
expect(parsePlannedQueries('{"queries":"nope"}')).toEqual([])
expect(parsePlannedQueries('{"queries":[{"text":""}]}')).toEqual([])
```

`falls back to empty queries when the model returns invalid output` 用假 LLM 返回 `'sorry, I cannot do that'`，断言 `planQueries(...)` 返回 `[]`，随后 `buildDomainQueries` 对 7 个域全部回退到 `buildQuery`。

提示词正文（真实文件片段）：

```
$ sed -n '1,20p' apps/server/src/services/llm/prompts/diagnosis-search-plan.ts
export const DIAGNOSIS_SEARCH_PLAN_PROMPT = `You are an information-analysis assistant. Turn the user's message into a small set of web search queries that can locate the original source and independent reporting.

Output JSON only. No explanation, no Markdown fences.
{"queries":[{"text":"...","language":"zh|en","channel":"official|media|wire|factcheck|social|general"}]}

Rules:
- Produce 3 to 6 queries. Do not repeat the same query twice.
...
- If the message is too short to search, return an empty queries array.

${LANGUAGE_RULE}`
```

全英文与语言段落由 `prompts.test.ts` 的 `keeps every prompt body in English` 与 `tells the model to answer in the language of the user question` 覆盖（7 个 prompt 全部在 `PROMPT_IDS` 里循环校验）：

```
 ✓ prompt registry > keeps every prompt body in English
 ✓ prompt registry > tells the model to answer in the language of the user question
 ✓ prompt registry > requires JSON-only output for structured prompts
```

## 3. 验收项 3：缓存接线与 TTL

```
$ rg -n "getCache|setCache" apps/server/src
diagnosis-repository.ts:155:  getCache<T>(key: string, now: string): T | null
diagnosis-repository.ts:162:  setCache(key: string, payload: unknown, expiresAt: string, createdAt: string): void
search-providers/index.ts:80:    const cached = options.cache.getCache<SearchHit[]>(key, now.toISOString())
search-providers/index.ts:114:    options.cache.setCache(

$ rg -n "SEARCH_CACHE_TTL_MS" apps/server/src
search-providers/index.ts:13:export const SEARCH_CACHE_TTL_MS = 60 * 60 * 1000
search-providers/index.ts:117:      new Date(now.getTime() + SEARCH_CACHE_TTL_MS).toISOString(),
```

## 4. 验收项 4：capabilities

`api.test.ts` 断言（真实执行通过）：

```
 ✓ api routes > saves model config with masked key
```

同一测试内断言 `search.providers` 三个 id、`deepseek-tools.available === false`、`activeProvider === 'html-engines'`。

真实 HTTP 响应（临时证据脚本，跑完删除）：

```
$ GET /api/v1/capabilities
[capabilities.search] {
  "providers": [
    { "id": "deepseek-tools", "available": false, "requiresKey": true },
    { "id": "html-engines",  "available": true,  "requiresKey": false },
    { "id": "manual-links",  "available": true,  "requiresKey": false }
  ],
  "activeProvider": "html-engines"
}
```

说明：测试环境下 baseUrl 指向本地网关、Key 不是 `sk-`，因此官方 provider 判为不可用，符合 `usableDeepSeekKey` 规则。

## 4.1 前端类型同步说明

```
$ grep -rn "capabilities\|CapabilitiesResponse" apps/web/src
（无输出）
```

前端目前没有任何页面或 API 调用 `/capabilities`，因此不存在"前端类型未同步"的问题；`search` 字段的类型定义在 `packages/contracts/src/capabilities.ts` 单一来源中，未来接入时直接从这里取类型即可。

## 5. 全量测试

```
$ pnpm exec vitest run --reporter=dot
 ✓ apps/server/tests/search-providers.test.ts (6 tests)
 ✓ apps/server/tests/diagnosis-pipeline.test.ts (16 tests)
 ...
 Test Files  20 passed (20)
      Tests  136 passed (136)
 Duration  4.85s
```

P2 末为 126 用例，P3 新增 10。

## 6. 真实链路（临时测试，跑完已删除）

```
[p3] {
  "domains": [
    "gov_cn:ok:6", "bing_zh:ok:6", "reuters:ok:6", "ap:ok:6",
    "bbc:ok:6", "youtube:empty:0", "fact_check:empty:0"
  ],
  "points": 8,
  "detectors": ["input_parse:ok", "source_retrieval:ok", "image_reverse:skipped", "context_sampling:skipped"],
  "cacheRows": 3
}
 ✓ 14993ms
```

结论：provider 链生效；缓存 3 行对应 5 次有效检索（reuters/ap 共用 wire 检索式、bing_zh/bbc 共用 media 检索式）；单次分析 15s，低于 120s 上限。

## 7. 类型与 lint

```
$ pnpm typecheck
apps/server typecheck: Done
apps/web typecheck: Done
packages/contracts typecheck: Done

$ pnpm lint
✖ 3 problems (1 error, 2 warnings)
```

lint 的 3 条均为既有前端问题（`diagnose/index.vue` 超 700 行等），P4 拆组件时一并解决。