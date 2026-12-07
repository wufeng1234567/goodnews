# 调研验证与实操记录

> 本阶段为纯方案调研，未修改业务代码，未执行构建/测试变更；仅记录本次实际执行的联网检索、本地接口检查与源码只读核对。

## 1. 联网检索验证（`search_web`）
1. `twitterapi.io socialdata.tools pricing X twitter search API alternative 2025 2026`
2. `xAI Grok API x_search live search pricing X posts search 2025 2026`
3. `X Twitter API v2 pay per use pricing free tier search tweets 2025 2026`
4. `X twitter SearchTimeline ProductDisabled search restricted shadowban cause fix`
5. `Serper Tavily Exa Brave search API free tier pricing 2025 2026`
6. `twitter graphql SearchTimeline "ProductDisabled" OR "DenySuspendedUsers" OR "400" OR "403" scraping account restricted`
7. `twitterapi.io minimum deposit pricing free credits x search endpoint`
8. `Nitter RSSHub twitter X search without account 2025 2026 working`
9. `Tavily Exa Serper search x.com tweets alternative to X API 2025 2026`
10. `"twitterapi.io" OR "socialdata.tools" review reliable reddit hackernews 2025 2026`
11. `socialdata.tools pricing minimum deposit free trial endpoint search tweets`

## 2. 本地运行环境核对
- 执行命令：
  `Invoke-RestMethod -Uri 'http://127.0.0.1:18610/api/v1/models/available' -TimeoutSec 10`
- 实际返回：状态 0，返回 34 个模型（`auto/glm-5.3-flash`、`workbuddy/deepseek-v4.1-flash`、`workbuddy/minimax-m3` 等），确认本地网关暂无 `grok` 模型。

## 3. 源码只读核对
- 核对 [channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/channels.ts#L129-L275)：确认 `runXSearchChannel` 尚无第三方 API 或 `site:x.com` 降级分支。
- 核对 [x-capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/hot/x-capture.ts#L180-L241) 与 [x-capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/hot/x-capture.ts#L515-L599)：确认仅捕获 `SearchTimeline` 状态并更新 `searchStatus = 'restricted'`。
- 核对 [capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/capture.ts#L43-L61) 与 [capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/capture.ts#L456-L470)：确认「关注博主」在 `from:` 搜索受限时已具备 `UserOriginalsTimeline` / `UserTweets` 主页兜底逻辑。
- 核对 [web-channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/web-channels.ts#L153-L212)、[service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/service.ts#L290-L378) 与 [llm-web-search.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/diagnosis/search-providers/llm-web-search.ts#L27-L42)：确认 `llmWebSearchProvider` 原生支持 `site:` 语法，且搜索各通道通过 `Promise.all(tasks)` 并发执行。
