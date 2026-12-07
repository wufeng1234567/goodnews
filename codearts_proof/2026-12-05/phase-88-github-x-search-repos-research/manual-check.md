# 调研验证与实操记录

> 本阶段未改动应用代码，未执行构建/单测；以下为本轮真实执行的 GitHub API 检索、仓库源码读取、联网搜索与 `api.fxtwitter.com` 实机探测结果。

## 1. GitHub API 仓库检索（2026-12-05）
执行 `https://api.github.com/search/repositories`（按 `stars` 降序，限定 `pushed:>2026-01-01 archived:false`）并抽查具体仓库信息：
- `Panniantong/Agent-Reach`: 117,297 stars, `pushed_at: 2026-12-04T13:06:06Z`
- `mvanhorn/last30days-skill`: 80,885 stars, `pushed_at: 2026-12-05T06:27:41Z`
- `DIYgod/RSSHub`: 47,530 stars, `pushed_at: 2026-12-05T11:37:38Z`
- `vladkens/twscrape`: 3,028 stars, `pushed_at: 2026-12-01T18:47:22Z`
- `6551Team/opentwitter-mcp`: 1,448 stars, `pushed_at: 2026-11-14T10:55:33Z`
- `ythx-101/x-tweet-fetcher`: 1,023 stars, `pushed_at: 2026-11-12T18:48:03Z`
- `Infatoshi/x-cli`: 433 stars, `pushed_at: 2026-06-07T04:36:23Z`
- `0xNyk/xint`: 263 stars, `pushed_at: 2026-12-03T03:32:07Z`
- `escape9th/x-post-reader`: 167 stars, `pushed_at: 2026-10-18T12:25:29Z`

## 2. 源码直读核对（`raw.githubusercontent.com`）
- `escape9th/x-post-reader/main/scripts/xpost.py`
- `Panniantong/Agent-Reach/main/agent_reach/channels/twitter.py`
- `mvanhorn/last30days-skill/main/skills/last30days/scripts/lib/x_api.py` 与仓库文件树（确认 `bird_x.py` / `grok_x.py` / `xai_x.py` / `xurl_x.py` / `vendor/bird-search`）
- `6551Team/opentwitter-mcp/main/docs/README_ZH.md`

## 3. 本机直连实测 `api.fxtwitter.com`（PowerShell `Invoke-RestMethod`）
- `GET https://api.fxtwitter.com/2/profile/OpenAI/statuses?count=3` -> **200 OK**（`len=46530`）
- `GET https://api.fxtwitter.com/OpenAI/status/2128580034936087028` -> **200 OK**（`len=4695`）
- `GET https://api.fxtwitter.com/2/conversation/2128580034936087028` -> **200 OK**（`len=44172`）
- `GET https://api.fxtwitter.com/2/trends?count=5` -> **200 OK**（`len=482`）
- `GET https://api.fxtwitter.com/2/search?q=Gemini&count=3&feed=top` -> **FAIL `(503) 服务器不可用`**
