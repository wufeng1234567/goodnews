# 调研过程与代码核对笔记

- **结论**：本阶段仅完成全网调研与现有代码/运行环境核对，**未修改任何业务源码**；待用户选定方案后再进入设计实现阶段。

## 已核对的本地代码触点

1. **关键词搜索 X 通道**：[channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/channels.ts#L129-L275)
   - `runXSearchChannel` 当前只调用 Playwright 抓包函数 `captureXHot`（构建 `https://x.com/search?q=...` 任务），若返回 `xStatus === 'failed'` 或 `auth_required`，直接把 `x` 通道标为 `failed`/`skipped` 并返回空列表，没有任何 API 或 `site:x.com` 网页兜底。
2. **X 受限判定逻辑**：[x-capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/hot/x-capture.ts#L180-L241) 与 [x-capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/hot/x-capture.ts#L515-L599)
   - 监听 `/i/api/graphql/` 响应：当 `SearchTimeline` HTTP `>= 400` 或 GraphQL 返回 `DenySuspendedUsers|ProductDisabled` 时记录 `sourceSearchRestricted = true`，最终把对应账号标为 `searchStatus = 'restricted'` 并排查全池是否全部受限。
3. **「关注博主」的现有兜底机制**：[capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/capture.ts#L43-L61) 与 [capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/capture.ts#L456-L470)
   - `captureTrackedXBloggers` 优先用 `from:` 聚合检索，但当返回 0 条且开启 `deepProfileFallback` 时，会自动降级单博主主页 `UserOriginalsTimeline` / `UserTweets` 抓取（账号搜索受限时自动放宽上限到 `10` 个），而 [x-parser.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/hot/x-parser.ts#L594-L605) 支持解析 `UserTweets` / `UserTweetsAndReplies` / `UserOriginalsTimeline` / `HomeLatestTimeline`。
4. **复用 `llmWebSearchProvider` 做 `site:x.com` 兜底的可行性与并发注意点**：
   - [llm-web-search.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/diagnosis/search-providers/llm-web-search.ts#L27-L42) 已有 `parseSiteRules` 和 `buildSearchPrompt`（明确要求模型 `respecting any site: filters if present`），支持直接搜索 `site:x.com`。
   - [service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/service.ts#L290-L378) 通过 `Promise.all(tasks)` 并发跑多通道；[web-channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/web-channels.ts#L153-L212) 在 Reddit 直连 403 时也会调用 `llmWebSearchProvider.search`。若后续在 `x` 通道新增 `llmWebSearchProvider` 网页兜底，需要限制同一轮搜索内本地 `127.0.0.1:3425` 网关联网调用的并发或串行排队，避免像 Phase 86 实测那样把其中一路拖超时。

## 运行环境核对
- 调用本地后端 `GET http://127.0.0.1:18610/api/v1/models/available`，当前共返回 **34 个可用模型**（含 `flash` / `standard` / `high` 三档，均为 DeepSeek/GLM/MiniMax/Kimi/Hunyuan/MiMo/Step 等），**不包含 Grok 系列模型**，因此无法免配置直接借用现有网关调用 xAI `x_search`。
