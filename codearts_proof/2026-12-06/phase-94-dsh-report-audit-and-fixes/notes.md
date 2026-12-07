# Phase 94 - 代码修改与排错笔记

## 修改文件清单

1. `d:\goodnews\goodnews_ts\apps\server\src\services\search\service.ts`
   - 为 `activeChannels.map(...)` 中每个通道增加 `AbortController` + `35_000ms` 独立软超时与 `try/catch` 降级，单通道超时仅标记自身 `failed` 并保留其余通道结果，不再拖垮整批 `/api/v1/search`。
2. `d:\goodnews\goodnews_ts\apps\server\src\services\search\web-channels.ts`
   - 将 `AI_WEB_TIMEOUT_MS` 从 `90_000ms` 降至 `25_000ms`，`REDDIT_DIRECT_TIMEOUT_MS` 设为 `4_000ms`，Reddit 联网兜底超时设为 `15_000ms`。
   - `runRedditChannel` 依次尝试 `www.reddit.com/search.json` 与 `old.reddit.com/search.json`。
3. `d:\goodnews\goodnews_ts\apps\server\src\services\search\dev-channels.ts`
   - `queryGithubRepos` 将 `in:name,description,topics` 适用范围从 `tokens.length === 1` 扩展到 `1..3` 词，避免长 README 泛匹配覆盖精准仓库。
4. `d:\goodnews\goodnews_ts\apps\mcp\src\client.ts`
   - 强化 `requestJson` 的错误解析，对字符串、对象和嵌套 `error.message` 统一安全序列化，彻底杜绝 `[object Object]`。
5. `d:\goodnews\goodnews_ts\apps\server\src\services\intel\feedback-service.ts` & `d:\goodnews\goodnews_ts\apps\server\src\api\routes\intel.ts`
   - 新增 `syncTweetMetrics(tweetId, metrics)`，将 `POST /intel/read-x-tweet` 拉取到的 `likes`、`retweets`、`comments`（映射为 `XBloggerPostMetrics.replies`）与 `fetched_at` 回写 `x_blogger_posts`。
6. `d:\goodnews\goodnews_ts\apps\mcp\src\formatters.ts`
   - `compactBloggerPosts` 增加 `metricsUpdatedAt` 与 `replies`，新增 `interleaveByAuthor` 按作者轮询交错输出，并在 `clip()` 中避免从 `https://...` 中间截断。
7. `d:\goodnews\goodnews_ts\apps\mcp\tests\mcp-server.test.ts` & `d:\goodnews\goodnews_ts\apps\server\tests\intel-feedback.test.ts`
   - 补充了作者轮询、URL 防截断、`syncTweetMetrics` 与 `compactShortEnQuery` 单元测试。

## 踩坑记录

- 初次运行 `pnpm typecheck` 发现 `XBloggerPostMetrics` 使用 `replies` 而非 `comments`，随即将 `syncTweetMetrics` 与 `compactBloggerPosts` 统一映射为 `replies`，重跑门禁全部通过。
