# 调研过程与代码核对笔记

- **结论**：本阶段为纯 GitHub 开源生态调研与外网接口实测，**未修改任何业务源码**。

## 关键发现梳理
1. **GitHub 热门仓库的真实底层**：
   - `Panniantong/Agent-Reach` 虽然高达 11.7 万星且昨日仍在更新，但读取其 `agent_reach/channels/twitter.py` 后确认，X 通道处于 `experimental`，依赖 `opencli` 接管 Chrome 并提示用户在专用浏览器手动登录 `x.com`——并未解决账号封控问题。
   - `mvanhorn/last30days-skill` 今日（2026-12-05）仍在更新，读取其 `skills/last30days/scripts/lib/` 与 README 后确认，全网搜 X 依然要插拔付费 Key（`X_BEARER_TOKEN` / `XAI_API_KEY` / `XQUIK_API_KEY`）或本地 Cookie（`bird-search`），核心靠 Reddit/HN/GitHub/Bluesky/Digg 等多平台对冲。
   - `escape9th/x-post-reader` 揭示了一条适合个人工具的免费路径：**FxEmbed v2 (`api.fxtwitter.com/2`)** + `vxtwitter` + `cdn.syndication.twimg.com`。实测博主时间线、单帖、评论串、趋势均返回 `200 OK`，唯有 `/2/search` 返回 `503`，印证了“免费看帖/跟博主可完全去账号化，实时全网关键词搜仍需靠第三方 REST API 或 `site:x.com` 网页降级”。
2. **与本地代码落点对照**：
   - [capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/capture.ts)：目前「关注博主」仍依赖 `XAccountScheduler` 分配已登录 X 账号走 Playwright 抓取；后续可优先新增无登录 `FxEmbed v2` 抓取器直接替代大多数公开博主抓源。
   - [channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/channels.ts)：`runXSearchChannel` 可叠加：可选第三方 X 搜索 API -> 本地已关注博主推文/网页 `site:x.com` 自动降级兜底。
   - [x-capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/hot/x-capture.ts)：本地已冻结账号应清理并在 UI 降低 Cookie 抓包入口优先级，避免用户再次误登主力号或小号触发封号。
