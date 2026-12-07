# 实现与踩坑笔记

## 改动文件清单

### 契约层（`packages/contracts`）
- 新增 [x-search-config.ts](file:///d:/goodnews/goodnews_ts/packages/contracts/src/x-search-config.ts)：定义 `XSearchApiProvider`（`'none' | 'twitterapi_io' | 'socialdata'`）、`xSearchApiConfigInputSchema`、`XSearchApiConfigPublic`、`XSearchApiTestResult`。
- 更新 [index.ts](file:///d:/goodnews/goodnews_ts/packages/contracts/src/index.ts) 导出，并重编 `@goodnews/contracts` `dist/` 产物。

### 后端（`apps/server`）
- [fxembed.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-public/fxembed.ts)（403 行）：FxEmbed v1/v2 + VxTwitter + Syndication 客户端，实现瞬态 404/5xx 重试、转推归属到被抓取博主、长文 `article.content.blocks` 拼接。
- [local-web-tools.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/agent/local-web-tools.ts)（530 行）：`readWebpageContent` 对 `parseXTweetUrl` 命中的公开推文链接优先走免登录镜像。
- [third-party-search.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-public/third-party-search.ts)（237 行）：封装 `TwitterAPI.io`（`X-API-Key`）与 `SocialData.tools`（`Bearer`）解析与查询。
- [search-api-config.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-public/search-api-config.ts)（172 行）：使用 `SettingsRepository` + `SecretBox` 加密保存 `x_search_api_config`，默认 `allowLocalCookieFallback: false`。
- [x-search-config.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/api/routes/x-search-config.ts)：注册 `/x-search-config` 查询、更新与测试连通接口。
- [capture-public.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/capture-public.ts)（167 行）与 [service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/service.ts)（366 行）：重点博主优先走免登录公开抓取。
- [llm-web-search.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/diagnosis/search-providers/llm-web-search.ts)（279 行）与 [web-channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/web-channels.ts)（400 行）：按 `baseUrl` 加 FIFO 异步排队，回环网关并发上限 1，放宽外层队列等待阈值至 `90_000ms`。
- [x-channel-fallback.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/x-channel-fallback.ts)（349 行）、[channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/channels.ts)（523 行）、[service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/service.ts)（536 行）、[app.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/app.ts)：串起三层 X 搜索容灾，并在 `filterByTimeRange` 允许无发布时间的 `X · 网页补搜` 结果通过（沿用年份过期检查）。
- 新增单测 [x-public.test.ts](file:///d:/goodnews/goodnews_ts/apps/server/tests/x-public.test.ts)。

### 前端（`apps/web`）
- 新增 [x-search-config.ts](file:///d:/goodnews/goodnews_ts/apps/web/src/api/x-search-config.ts) 与 [XSearchApiCard.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/settings/components/XSearchApiCard.vue)（201 行），嵌入 [index.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/settings/index.vue)。
- 更新 [XBloggerPanel.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/components/XBloggerPanel.vue)（549 行）、[useXBloggers.ts](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/composables/useXBloggers.ts)、[GlobalHotAuthPopover.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/components/GlobalHotAuthPopover.vue)（448 行）、[XAccountManager.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/settings/components/XAccountManager.vue)。

## 踩坑与修复
1. **FxEmbed 返回转推归属处理**：实测 `karpathy` 等博主时间线会带入他转发的其它作者推文；在 `parseFxEmbedProfilePayload` 中结合 `reposted_by` 与 `author.screen_name !== requestedHandle && !replying_to` 识别为转推，若开启 `includeRetweets` 则将 `bloggerHandle` 归属于请求博主，保证分组筛选正常命中。
2. **TypeScript 严格空值收窄**：`Boolean(replyingTo) && replyingTo.toLowerCase()` 在 `fxembed.ts` 触发 `TS18047`，改为 `Boolean(replyingTo && replyingTo.toLowerCase() !== requestedLower)` 后消除。
3. **前后端包边界区分**：`apps/web` 未将 `@goodnews/contracts` 作为工作区依赖（`vue-tsc` 报 `TS2307`），遵循 `apps/web/src/api/models.ts` / `x-bloggers.ts` 惯例在 [x-search-config.ts](file:///d:/goodnews/goodnews_ts/apps/web/src/api/x-search-config.ts) 本地声明纯 TypeScript 类型。
4. **单测写接口同源校验**：`registerSecurity` 校验写请求（`PUT`/`POST`/`DELETE`）必须携带本机允许的 `Origin` 请求头，测试调用 `app.inject` 补充 `origin: 'http://127.0.0.1:18620'` 后通过。
5. **无号网页补搜日期缺失被过滤**：`KeywordSearchService.filterByTimeRange` 原来只豁免 `zh_guides`/`web` 的无日期条目，本次放行 `item.channel === 'x' && item.sourceName.includes('网页补搜')` 并对 `x` 通道统一接入 `filterWithEvergreenFallback`。
6. **行数红线守恒**：避开了接近 700 行红线的 `store.ts`（697 行）与 `x-capture.ts`（693 行），所有新建/修改非测试文件均控制在 550 行以内。
