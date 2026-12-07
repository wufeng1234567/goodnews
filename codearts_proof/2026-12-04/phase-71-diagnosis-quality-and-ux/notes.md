# 改动与排错记录（Phase 71）

## 1. 核心代码改动清单（含实测行数）

### 契约与前端 API
- `packages/contracts/src/diagnosis.ts` (261 lines)：新增 `tech_official`、`en_web` 来源域标识；为 `DiagnosisCard` 增加 `analysisSummary`、`keyFacts`。
- `apps/web/src/api/sse.ts` (53 lines)：抽出通用 POST SSE 读取器 `readPostSse<T>`。
- `apps/web/src/api/resources.ts` (681 lines)：补充 `DiagnosisStreamEvent` 与 `streamCreateDiagnosis`。
- `apps/web/src/api/global-hot.ts` (299 lines)：复用 `readPostSse`；调整 `formatGlobalHotForDiagnosis`，过滤 `作者`/`来源` 噪音行，规范输出 ISO `发布日期` 与 `原文链接`。

### 后端检索、正文抓取与分析管线
- `apps/server/src/services/diagnosis/pipeline/types.ts` (104 lines)：增加 `cleanText`、`referenceUrls`、`signal`。
- `apps/server/src/services/diagnosis/pipeline/normalize.ts` (44 lines)：实现 `extractReferenceUrls` 与 `stripMetadataLines`。
- `apps/server/src/services/diagnosis/profile.ts` (292 lines)：扩展 AI/科技关键词，导出兼容 ISO 日期的 `detectTimeHint`，并在 `buildEnglishQuery` 对子串重复实体去重。
- `apps/server/src/services/diagnosis/pipeline/plan.ts` (293 lines)：改用剥离元数据后的 `cleanText` 解析与规划检索式。
- `apps/server/src/services/diagnosis/domains.ts` (200 lines)：新增 `tech_official` 与 `en_web`，收窄科技话题域为 `['bing_zh', 'tech_official', 'en_web', 'reuters']`。
- `apps/server/src/services/diagnosis/search.ts` (680 lines)：
  - `searchSogou`、`searchBing`、`searchDuckDuckGo`、`fetchExcerpt` 统一改用 `proxyFetch(..., { mode: 'auto' })`；
  - `decodeEntities` 增加十进制/十六进制数字实体解码（如 `&#183;` → `·`）；
  - `parseBingHtml` 通过 `resolveBingResultUrl` 解码 `bing.com/ck/a?...&u=a1...` 原链；
  - `searchBing` 支持 `www.bing.com` ⇄ `cn.bing.com` 回退及 `simplifyBingQuery` 简化词重试，`searchWeb` 将 Bing 设为中英文首选项；
  - 新增 `extractReadableHtml` / `extractExcerptFromHtml`，优先提取 `<article>` / `<main>` 正文并支持 `<meta description>` 兜底。
- `apps/server/src/services/diagnosis/search-providers/html-engines.ts` (109 lines)：`filterRelevantHits` 增加英文词元命中保留逻辑，并在有内容页时过滤根域名首页。
- `apps/server/src/services/diagnosis/pipeline/fetch.ts` (118 lines)：注入 `referenceUrls` 一手摘录并通过 `canonicalUrl` 归一化尾部 `/` 与 `#hash` 去重。
- `apps/server/src/services/diagnosis/points.ts` (380 lines)：增强 URL 级 `identityOf`（GitHub / HuggingFace / arXiv / AI 实验室归为 `primary`，`*.github.io` 归为 `personal`），精简 `buildUnderstanding` 并让 `buildNextSteps` 按科技/通用主题分流。
- `apps/server/src/services/llm/prompts/diagnosis-summary.ts` (18 lines) & `apps/server/tests/__snapshots__/prompts.test.ts.snap`：引导模型产出包含真实技术规格与发布状态的要点与综述。
- `apps/server/src/services/diagnosis/pipeline/assemble.ts` (266 lines)：补充 `synthesizeCardBrief` 归纳 `analysisSummary` 与 `keyFacts`。
- `apps/server/src/services/diagnosis/pipeline/run.ts` (97 lines) & `apps/server/src/api/routes/diagnoses.ts` (118 lines)：贯通 `AbortSignal` 与 `POST /api/v1/diagnoses/stream` SSE 接口。

### 前端采集转核查与诊断页重构
- `apps/web/src/views/collect/composables/useGlobalHot.ts` (649 lines) & `apps/web/src/views/collect/index.vue` (627 lines)：写入 `sessionStorage` 后直接跳往 `/diagnose?run=1`。
- `apps/web/src/views/diagnose/composables/useDiagnosis.ts` (202 lines)、`apps/web/src/views/diagnose/conclusion.ts` (119 lines)、`PointCard.vue` (274 lines)、`PointList.vue` (98 lines)、`index.vue` (463 lines)：接入 SSE 分步进度、支持取消请求、倒金字塔呈现 `analysisSummary` + `keyFacts` + 统一单键「复制报告」，改用细分割线与悬停微图标替代重复按钮与嵌套边框。

### 新增/更新测试
- `apps/server/tests/diagnosis-quality.test.ts` (127 lines)：共 6 项单元测试，覆盖元数据清洗、科技 4 域路由、URL 权威度分级、主题化 `nextSteps`、Bing `ck/a` 解码、`<article>` 正文摘录与 `<meta description>` 兜底。
- `apps/server/tests/search-filter.test.ts` (67 lines)：共 5 项单元测试，覆盖词典站点屏蔽、混排查询英文实体保留及首页过滤行为。

## 2. 关键踩坑与修复

- **Bing 国际版点击追踪跳链拦截**：`www.bing.com` 对外返回的搜索结果 `href` 均经过 `/ck/a?...&u=a1<base64url>` 包装，若直接按 URL 子串过滤会导致国际检索整页归零；解码 `u` 参数 `a1` 后缀的 Base64Url 即稳定还原官方域名。
- **GitHub / SSR 页面正文被页头 Chrome 截断**：原有摘录扫描整份 HTML，页头导航栏中较长的仓库路径字符串率先命中实体词导致返回标题文本；改为先抽取 `<article>` / `<main>` 块再做段落筛选，直接命中技术报告中的 `2.74T` / `66B` 等具体参数。
