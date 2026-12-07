# Phase 105 AI 交互与方案核验摘要

## 1. GitHub 2026-12 开源调研与实测定位

- **B 站**：核验 `jackwener/OpenCLI`（`clis/bilibili/comments.js`，`2026-12-07 16:15`）并配合本地 Node 实测（`BV1hWE4z4Eqa`）确认：`/x/v2/reply/wbi/main` 在 2026 匿名访客态被服务端限至 Top 3~4 父评（`is_end: true`），且置顶与热评分布在 `data.upper.top`、`data.top_replies` 与 `data.hots`；而 `/x/v2/reply/reply`（`sort=2`）楼中楼热评仍可免登录多页展开。
- **抖音**：核验 `jackwener/OpenCLI` PR `#2855`（`2026-11-25 13:12`）确认：纯 HTTP 传伪造 `a_bogus=1` 难以直接拉取 `/aweme/v1/web/comment/list/reply/` 楼中楼，需在浏览器页面原生 JS 环境下用 `Promise.race` 超时哨兵（`STALLED`）完成同源请求并在子楼展开间拉长抖动退避（2.5–4.5s）。
- **小红书**：核验 `NanmiCoder/MediaCrawler`（`2026-12-07 15:42` 已停更删库）与 `jackwener/OpenCLI`（`clis/xiaohongshu/comments.js`、`risk-control.js`）：继续保持 `safe_note_only` 零登录为默认路线，补齐 SSR 内嵌 `sub_comments` 解析；`guarded_comments` 按父容器赞数与回复数热度排序仅展开前 `<=6` 个最热楼中楼，命中 `300013`/验证码即刻冷却 6 小时。
- **淘宝 / 天猫**：核验 `LeapYa/taobao-review-crawler`（`2026-11-09 12:44`）并实测：PC 端详情页评价 DOM 受 `x5sec` 隔离；携带隔离小号 Cookie 可走 `mtop.taobao.rate.detaillist.get` v6.0（`sign = md5(token & t & 12574478 & data)`），提取 `feedback`、`skuValueStr`、`appendedFeed`（追评）、`reply`（商家回复）及 `interactInfo.likeCount`。命中 `RGV587`/滑块时采取零重试 6 小时冷却熔断（无 Cookie 匿名探测仅提示 `taobao_auth_or_paste_required`，不误锁冷却）。
- **京东**：结合开源 `pc_club_productPageComments` / `club.jd.com` 结构与 `OpenCLI` `clis/jd/page-state.js`：将 `afterUserComment`（买家追评）与 `replies`/`replyList`（互动回复）建模为父评下 `depth=2` 子楼，提取 `hotCommentTagStatistics` 印象标签，支持 `all_hot / negative / append / with_media` 筛选；遇 `passport.jd.com` 或 `risk_handler` 零重试即停并进入 2 小时冷却。

## 2. 异构蜂群分工协同记录

- **Stage 0（主代理）**：扩展 `@goodnews/contracts`（`SocialCollectPlatform`、`EcommerceCollectMode`、`ReviewFilter`、`append_reversal`）与 `collectors/types.ts`、`url.ts`（含 `isDeadEcommerceUrl` 与淘宝短链 HTML 内嵌跳转解析）。
- **Stage 1（4 路并行：Neon High × 2 + Hydrogen High × 2）**：
  - `ecom-collectors`（`gemini-4-neon-high`）：新建 `taobao.ts`、`taobao-browser.ts`、`jd.ts`、`jd-browser.ts` 与 `ecom-collectors.test.ts`；
  - `video-social-collectors`（`gemini-4-hydrogen-high`）：升级 `bilibili.ts`、`douyin.ts`、`douyin-browser.ts`、`xiaohongshu.ts`、`xiaohongshu-dom.ts`、`xiaohongshu-public.ts` 与 `video-social-hot-replies.test.ts`；
  - `server-insights-auth`（`gemini-4-neon-high`）：新建 `structured-paste.ts`，升级 `insights.ts`、`thread-insights.ts`、`platform-credentials.ts`、`login-service.ts`、`bilibili-channel.ts` 与 `structured-paste-and-reversal.test.ts`；
  - `web-five-platforms`（`gemini-4-hydrogen-high`）：新建 `PlatformSafetyStrip.vue`，升级 `detect-social-link.ts`、`useCollect.ts`、`SocialTargetCollectPanel.vue`、`LinkCollectResult.vue`、`ReviewTextImportPanel.vue`、`CommentThreadInsightsSection.vue`、`PlatformAuthCard.vue` 与 API 层。
- **Stage 2 & 3（主代理）**：完成 `capabilities.ts`、`service.ts`、`routes/comments.ts`、`apps/mcp/src/tools-social.ts`、`SKILL.md` 接线同步、全仓门禁检查、`18619` 端口实测及原子提交。

（注：全程无实拍敏感截图，所有调试数据与测试示例均已脱敏，不含任何真实 Cookie、密钥或账号凭据。）
