# Phase 91 代码改动与排错记录

## 1. 合约与免费搜索索引服务
- 更新 [x-search-config.ts](file:///d:/goodnews/goodnews_ts/packages/contracts/src/x-search-config.ts)：新增 `xFreeIndexProviderSchema`（`'none' | 'serper' | 'brave' | 'tavily' | 'searxng'`）、`indexProvider`、`indexApiKey` / `clearIndexApiKey` / `indexApiKeyMasked` 与 `searxngBaseUrl` 字段，并构建 `@goodnews/contracts`。
- 新增 [free-index-search.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-public/free-index-search.ts)：统一封装 `Serper`、`Brave Search`、`Tavily`、`SearXNG` 四家免费层索引客户端与结果解析（含相对时间 `2 days ago` 解析与本地回环 SearXNG 直连分支）。
- 更新 [search-api-config.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-public/search-api-config.ts) 与 [app.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/app.ts)：使用 `SecretBox` 密文持久化索引 API Key、校验 SearXNG 地址合法性，并在 `/x-search-config/test` 联合探测 FxEmbed 与外部索引连通性。

## 2. FxEmbed 单帖详情回水与 4 段式检索漏斗
- 更新 [fxembed.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-public/fxembed.ts)：新增轻量 `fetchFxEmbedTweetSummary`（`FxEmbed -> VxTwitter -> Syndication` 级联，不额外拉取评论串），补齐正文、发布时间与点赞/转发/回复统计，精简公共辅助函数保持 `492` 行。
- 重构 [x-channel-fallback.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/x-channel-fallback.ts) 与 [channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/channels.ts)：实现 `buildXFanoutQueries`、Stage 1 本地排序检索、Stage 2A 免费索引并发、Stage 2B 无引号多视角网页补搜与 Stage 3 `hydrateDiscoveredTweetItems` 详情回水。
- 更新 [synthesizer.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/synthesizer.ts) 与 [service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/service.ts)：修复近时段保留已回水外部推文的逻辑，新增 `hasExplicitCommercialCue` 阻止 LLM 对 `关注博主库` 或无商业推销特征的免费教程误置 `isAdOrReseller`。

## 3. 前端配置与测试覆盖
- 更新 [x-search-config.ts](file:///d:/goodnews/goodnews_ts/apps/web/src/api/x-search-config.ts) 与 [XSearchApiCard.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/settings/components/XSearchApiCard.vue)：支持在设置页选择 Serper/Brave/Tavily/SearXNG、安全填写/清空 Key 与申请外链。
- 扩充 [x-public.test.ts](file:///d:/goodnews/goodnews_ts/apps/server/tests/x-public.test.ts)：新增 4 家免费索引解析与分发、加密保存、无引号 Fan-out、Handle 自匹配隔离、`30h` 近时段放宽、FxEmbed 回水及商业广告守卫单测。

## 4. 实机排错与修复
1. 初版 `buildXFanoutQueries` 在内置网关查询里保留双引号与 `OR`（如 `"Google AI Pro" student`、`SheerID OR edu`），在本地串行网关下超时报错；改为无引号精简短词并限制内置阶段最多跑 2 组高胜率变体，耗时降至零超时。
2. 16 位博主全量抓满 `228` 条后暴露 `queryLocalBloggerPool` 把 `blogger_handle` 拼进匹配文本且 SQL 预截断过窄；拆分为「仅匹配推文正文 + 最低 2 词命中 + 放宽 SQL 范围后按严格时间窗与命中度排序」，实测 `useLlm: true` 全流程直接召回 8 条高相关非广告推文（5 位作者）。
