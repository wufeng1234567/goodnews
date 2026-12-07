# Phase 75: 代码改造与排错记录

## 1. 改动文件清单（共 13 个文件，均控制在 700 行内）

| 模块 | 文件路径 | 行数 | 主要改动 |
| --- | --- | --- | --- |
| Contracts | `packages/contracts/src/search.ts` | 131 | 新增 `KeywordSearchTimeRange` 类型与 `KeywordSearchReport.timeRange` |
| Web API | `apps/web/src/api/search.ts` | 168 | `KeywordSearchReport` / `KeywordSearchInput` 同步 `timeRange` |
| Server Route | `apps/server/src/api/routes/search.ts` | 119 | `/search` 与 `/search/stream` 增加 `timeRange` zod 校验与透传 |
| Search Tool | `apps/server/src/services/search/tool.ts` | 61 | 工具入参增加 `timeRange`（默认 `'30d'`）并透传 |
| Agent Runtime | `apps/server/src/agent/runtime.ts` | 668 | `buildArgs` 的 `keyword_search` 分支按问句自动推断 `'24h' \| '7d' \| '30d' \| '90d'` |
| Planner | `apps/server/src/services/search/planner.ts` | 342 | 扩展 `TOKEN_SYNONYMS`（`免费`/`free`/`低价`/`优惠` 匹配 `羊毛`、`大羊毛`、`港币`、`日元`、`元/月`、`年卡`、`月付`、`0刀`、`0元`、`折扣`、`试用`） |
| Channels | `apps/server/src/services/search/channels.ts` | 615 | 导出 `TIME_RANGE_HOURS`/`timeRangeCutoffDate`/`formatYmd`；5 通道查询时间参数；修复 `@@username`（`replace(/^@+/, '')`）；扩展 `RESELLER_AD_RE` 与 `HARD_NOISE_RE` |
| Synthesizer | `apps/server/src/services/search/synthesizer.ts` | 317 | 并行拆分 `runMain` (`45s`) 与 `translateEnglishBriefs` (`22s`)；`MAX_SAMPLE = 24`；`deals` 配额采样；`DEALS_SYNTHESIS_PROMPT`；短 GitHub 仓库标签提取 |
| Service | `apps/server/src/services/search/service.ts` | 401 | `timeRange`（默认 `'30d'`）与 `filterByTimeRange`（单通道与排序前全局双过滤） |
| Tests | `apps/server/tests/keyword-search.test.ts` | 277 | 覆盖 `filterByTimeRange`、`到货了` 广告正则、`gemini://` 噪声过滤、GitHub 短标签、`港区大羊毛 34元` 排序（共 8 个用例） |
| Composable | `apps/web/src/views/collect/composables/useKeywordSearch.ts` | 398 | `timeRange` 响应式状态与 `localStorage` (`goodnews:kw-search:prefs:v1`) 持久化 |
| UI Panel | `apps/web/src/views/collect/components/KeywordSearchPanel.vue` | 583 | 顶部时间筛选 `<select class="ks-select">`、`AI 要点提炼` 中的时间标签、作者前缀规范化 `@{{ author.replace(/^@+/, '') }}` |
| Styles | `apps/web/src/views/collect/components/keyword-search.css` | 174 | 时间筛选下拉框及清单时间标记样式 |

## 2. 排错与关键细节

1. **X 通道作者名双 `@` 修复**
   - `x-parser.ts` 已返回 `@screenName`，`channels.ts` 与前端展示叠加 `@` 导致 `@@username`。统一改为入库剥除前导 `@` 并在视图端做一次 `.replace(/^@+/, '')` 兜底展示。
2. **引流与协议噪声识别**
   - `RESELLER_AD_RE` 新增匹配：`到货了...限量`、`卖完就没了`、`限量...兑换`、`免绑卡直接兑换`、`只到了一批`、`🛒`、`\bprompt\s+mastery\s+guide\b`。
   - `HARD_NOISE_RE` 新增 `\bgemini:\/\/|\bgemini\s+capsule\b`，拦截同名旧互联网协议帖子。
3. **提炼超时拆分**
   - `task-1403` / `task-1407` 实测单次大模型生成清单与全部英文条目中文摘要耗时 `28010 ms` 导致超时；拆分为主提炼（`45_000 ms`，不夹带 `briefs`）与独立并行的 `translateEnglishBriefs`（`22_000 ms`）后，完整 SSE 端到端含 X 无头抓取在 `44288 ms` 内成功完成并输出 5 条可执行方法。
