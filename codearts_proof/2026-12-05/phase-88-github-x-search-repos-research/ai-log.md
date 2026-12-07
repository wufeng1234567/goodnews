# AI 交互与 GitHub 开源方案调研摘要

> 全部仓库星标数、最近推送时间（`pushed_at`）及底层实现均于 **2026-12-05** 通过 GitHub API、源码直读及本机 HTTP 实测核验。

## 1. 最核心发现：免登录 FxEmbed v2 API 本机实测可用

从 **[escape9th/x-post-reader](https://github.com/escape9th/x-post-reader)**（167 ⭐，`pushed_at: 2026-10-18`，Python 标准库 CLI + MCP + Skill）源码 `scripts/xpost.py` 提取到其核心链路：**FxEmbed (`api.fxtwitter.com` / `api.fxtwitter.com/2`) + `api.vxtwitter.com` + `cdn.syndication.twimg.com`**。

于 2026-12-05 本机直连实测各接口真实可用性：
- **拉取博主最新推文列表**：`GET https://api.fxtwitter.com/2/profile/OpenAI/statuses?count=3` -> **200 OK**（返回 46,530 字节完整推文 JSON）
- **单条推文全文**：`GET https://api.fxtwitter.com/OpenAI/status/2128580034936087028` -> **200 OK**（返回 4,695 字节）
- **推文串与评论区**：`GET https://api.fxtwitter.com/2/conversation/2128580034936087028` -> **200 OK**（返回 44,172 字节）
- **X 热搜趋势**：`GET https://api.fxtwitter.com/2/trends?count=5` -> **200 OK**（返回 482 字节）
- **全网关键词搜索**：`GET https://api.fxtwitter.com/2/search?q=Gemini&count=3&feed=top` -> **HTTP 503 服务器不可用**（确认免费公开全网搜接口目前不可用/极不稳定，作者脚本亦注明空结果 404 问题）

**结论**：FxEmbed v2 能以 **\$0 成本、免登录、0 封号风险** 直接解决 `goodnews_ts` 的「关注博主」「单帖全文/评论区鉴定」「热搜趋势」，但无法独立承担实时全网关键词搜索。

---

## 2. GitHub 仍在维护的代表项目核查（按技术路线分类）

| 仓库 | Star / 最近更新 | 语言与形态 | 实查底层机制（读源码核验） | 对本项目的适用性 |
| --- | --- | --- | --- | --- |
| **[escape9th/x-post-reader](https://github.com/escape9th/x-post-reader)** | 167 ⭐ / `2026-10-18` | Python CLI + MCP + Skill | 调 `api.fxtwitter.com/2`、`vxtwitter`、`syndication` 免费公开镜像 | **极高**：适合直接借鉴其 FxEmbed v2 协议替换「关注博主」与单帖读取 |
| **[ythx-101/x-tweet-fetcher](https://github.com/ythx-101/x-tweet-fetcher)** | 1,023 ⭐ / `2026-11-12` | Python CLI + 库 | 三后端路由：`fxtwitter`（单帖/资料）-> 自建 `nitter`（搜索/时间线）-> `Camofox`/`Playwright` | **高（部分借鉴）**：三段式自动降级思路值得复用；其搜索仍需自建 Nitter 或浏览器 |
| **[mvanhorn/last30days-skill](https://github.com/mvanhorn/last30days-skill)** | 80,885 ⭐ / `2026-12-05` | Python Skill | 多源社会化检索（Reddit/HN/GitHub/YouTube/Polymarket/Digg/Bluesky/X）；核查 `skills/last30days/scripts/lib/` 确认 X 端依赖官方 `X_BEARER_TOKEN`、xAI `XAI_API_KEY`、`XQUIK_API_KEY` 或浏览器 Cookie（`bird-search`） | **架构验证**：证明全网搜 X 没有免费免号银弹，须靠多源对冲 + 可选 API Key |
| **[Panniantong/Agent-Reach](https://github.com/Panniantong/Agent-Reach)** | 117,297 ⭐ / `2026-12-04` | Python 多平台 CLI 聚合 | 核查 `agent_reach/channels/twitter.py`：标注 `experimental`，底层靠 `opencli` 驱动专用 Chrome，仍须用户手动登录自己的 `x.com` 账号 | **不适合替代**：与当前项目一样依赖登录个人 X 号，避不开封号风险 |
| **[6551Team/opentwitter-mcp](https://github.com/6551Team/opentwitter-mcp)** | 1,448 ⭐ / `2026-11-14` | Python MCP | 连接 `ai.6551.io`（需申请 `OPENNEWS_TOKEN`），提供关键词搜推、KOL 追踪、删帖记录等 | **备选参考**：纯 API 托管，不碰本地 X 号；强绑定单一第三方服务 |
| **[0xNyk/xint](https://github.com/0xNyk/xint)**（含 Rust 版 `xint-rs`） | 263 ⭐ / `2026-12-03` | TypeScript / Rust CLI + MCP | 明确放弃爬虫，仅走预付官方 X API + xAI API | 适合高预算官方合规场景 |
| **[Infatoshi/x-cli](https://github.com/Infatoshi/x-cli)** | 433 ⭐ / `2026-06-07` | Python CLI（配 `x-mcp`） | 封装官方 X API v2（需开发者账号付费额度） | 同上 |
| **[vladkens/twscrape](https://github.com/vladkens/twscrape)** | 3,028 ⭐ / `2026-12-01` | Python 异步库 + CLI | `curl-cffi` 模拟 TLS 指纹 + SQLite 多号池轮换（需自带 `auth_token`/`ct0` + 住宅代理） | **强烈不建议再用**：刚因账号搜推被冻结 2 个号，继续堆号+买代理维护成本与风险太高 |

---

## 3. 落到 `goodnews_ts` 的推荐改造方向

1. **第一刀（纯免费，彻底去登录）**：把「关注博主」（`apps/server/src/services/x-bloggers/capture.ts`）和单条推文读取优先切到 **FxEmbed v2 (`api.fxtwitter.com/2`)**，辅以 `vxtwitter` / `syndication` 互备——不登录任何 X 账号即可抓博主最新推文、Thread、评论区与热搜趋势。
2. **第二刀（「全网搜」X 通道无号化）**：在 `apps/server/src/services/search/channels.ts` 为 `x` 通道建立多层无号容灾：
   - 若设置页填了第三方只读 X API Key（`TwitterAPI.io` / `SocialData.tools`），直连低价实时搜索；
   - 未填 Key 时自动「命中已关注博主的 FxEmbed 推文池本地筛选 + `site:x.com` 网页降级补搜」，并控制本地 `3425` 网关并发超时；
   - UI 将原本强依赖「登录 X」的入口降级为非必需高级/风险选项，默认无号直接开用。
