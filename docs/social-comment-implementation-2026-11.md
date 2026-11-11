# 社媒评论采集正式落地记录（2026-11-11）

## 1. 落地范围

本轮把调研结论中可实测、可维护的两条路线接入了现有 goodnews 后端：

- **Bilibili**：`backend/app/platforms/bilibili.py`
  - 主评论默认改为 `/x/v2/reply/main?mode=2` cursor 分页（匿名第一页可通，深翻页用登录 Cookie）。
  - 保留 `/x/v2/reply/wbi/main` 本地 WBI 签名 fallback（mixin key 缓存 6 小时；`-403` 自动刷新）。
  - 楼中楼继续使用 `/x/v2/reply/reply`，`ps=20`（服务端对更大 `ps` 静默截断）。
  - 解析 `/x/v2/reply/main` 的 `top_replies` 和 `replies`，按 `rpid_str` 去重。
- **抖音**：`backend/app/platforms/douyin.py`
  - 一级评论改为纯 HTTP `/aweme/v1/web/comment/list/`，`count=50`，`cursor` 翻页；匿名 `ttwid` 由 `ttwid/union/register` 自动获取。
  - 楼中楼使用 `/aweme/v1/web/comment/list/reply/`，需要登录 `sessionid`；空响应会重试两次，仍为空则保留一级评论并给出 warning，不拖垮整个任务。
  - 视频详情使用 `/aweme/v1/web/aweme/detail/`，由本地 Node secsdk 运行时生成 `x-secsdk-web-signature`；不启动浏览器进程。
  - **D2 fallback 已接入**：一级评论/楼中楼先使用 `a_bogus` 占位；若空体/签名失败，自动调用本地 `bdms` 生成有效 `a_bogus` 后重试一次。
  - 新增 `backend/app/platforms/douyin_js/`（secsdk + bdms 运行时，来源说明见其 README）。
- **小红书**：本轮未接入纯 API 默认链路。现有 `xiaohongshu.py` 仍为登录态浏览器 XHR；调研报告指出纯算路线需要真实登录 + `xsec_token`，且当前 `xiaohongshu.json` 打开会跳登录页（登录态已失效），无法完成端到端验证，因此不把未验证路线放进生产默认路径。恢复条件：用户用 `scripts\social-login.bat xiaohongshu` 重新扫码，并提供一个带 `xsec_token` 的笔记链接后再跑 X1 探针。
- **任务进度**：`SocialJobService` 已接收适配器的增量 `progress_callback`，按已抓取量更新进度（5%–95%），不再只在开始/结束跳变。
- **小红书登录自动关闭 bug 修复**：`social_auth.py` 不再把游客态 `web_session` 当成登录成功。登录窗口打开后先记录访客 `web_session` 基线，只有该值发生变化（真实登录换发新会话）才保存 storage state；实测打开登录窗口后 4 秒仍保持 `waiting`，不会提前显示登录完成。

## 2. 关键行为

### Bilibili

- `max_comments <= 200` 使用 `mode=3` 热门序预览（每 root 最多 5 条回复）。
- `max_comments == 0` 或 `> 200` 使用 `mode=2` 时间序全量；跑到 `cursor.is_end=true` 或达到上限。
- 主评论接口失败时自动尝试 WBI fallback；WBI 密钥来自 `nav` 的 `wbi_img`。
- 全量结果按评论树计数（主评论 + 楼中楼），`has_more` 正确反映是否到平台末尾。

### 抖音

- `max_comments <= 200` 为预览：没有登录态时只取一级评论并给出 warning。
- `max_comments == 0` 或 `> 200` 为全量：遇到有回复的 root 但无 `sessionid` 会抛 `platform_auth_required`，提示先登录。
- `count=50` 固定；`count=100` 不会使用（会跳过 50 条 cursor 位）。
- 一级评论按 `cid` 去重；楼中楼按回复 `cid` 去重。
- 详情接口需要保存的登录态 localStorage（`security-sdk/*`）和 `sessionid`；缺少时明确提示重新扫码登录。

## 3. 验证与速度

- `ruff check app tests scripts`：通过。
- `pytest -q`：23 passed。
- 当前适配器实测（单机、单会话、无代理）：
  - Bilibili 生产全量任务 `BV1MN4y177PB`，`max_comments=0`、不含楼中楼：**50,840 条 / 750.7 秒 ≈ 4,063 条/分钟**，`has_more=false`；数据库快照可读，导出的 XLSX 5.81 MB。
  - Bilibili `BV1ApnK65EuV` 全量小视频（含楼中楼）：577 条 / 13.4 秒 ≈ **2,584 条/分钟**。
  - 抖音生产任务 `max_comments=10000`、不含楼中楼：**10,000 条 / 110.4 秒 ≈ 5,435 条/分钟**，`has_more=true`（达到目标上限）。
  - 抖音 `max_comments=1000`、含楼中楼：1,000 条 / 15.1 秒 ≈ **3,973 条/分钟**（含 0.2 秒楼中楼限速）。
  - 研究探针的极限值（未含生产 sleep）：B 站主评论 50,839 条 / 498 秒 ≈ 6,120 条/分钟；抖音主评论 9,648 条 / 70.8 秒 ≈ 8,175 条/分钟；抖音单 root 3,137 条回复 / 25.9 秒 ≈ 7,270 条/分钟。
- Bilibili 实际适配器回归（小视频 `BV1ApnK65EuV`，`max_comments=0`）：145 条主评论 + 432 条回复 = 577 条，平台声明 593，12.5 秒，`has_more=false`。
- Douyin 实际适配器回归（`7690992782325240232`）：
  - `max_comments=100, include_replies=False`：100 条一级评论，`has_more=true`。
  - `max_comments=200, include_replies=True`：10 条主评论 + 190 条回复 = 200，`has_more=true`。
  - 详情接口 + secsdk 签名：正常返回 `aweme_detail`，标题/作者/评论数正确。
- 未启动或重启前端 Vite；未修改 8010/5173 运行进程。

## 4. 生产任务压测

- 新增 [social_job_bench.py](<../backend/scripts/social_job_bench.py>)：直接走 `SocialJobService`（PostgreSQL 任务/记录、后台 task、导出同一套链路），用于正式压测。
- Bilibili 小视频 smoke：`max_comments=200` 完成，200 条、9.1 秒。
- Bilibili 大视频 `BV1MN4y177PB` 全量任务：**完成，50,840 条 / 750.7 秒 ≈ 4,063 条/分钟，`has_more=false`**；数据库快照和 XLSX 导出均已验证。旧版的 `count_comment_tree` 全量重算 O(n²) 风险已改为 `fetched_total` 增量计数。
- 抖音 `max_comments=10000` 生产任务：**完成，10,000 条 / 110.4 秒 ≈ 5,435 条/分钟**，`has_more=true`（达到目标上限）；数据库快照和 `SocialJobService` 进度回调正常。
- 抖音楼中楼空响应已加 2 次退避重试和 0.2 秒请求间隔，避免把单 root 的限流误判为任务失败。

## 5. 运行前置

- Node.js 可用（`node` 在 PATH）；抖音详情签名通过 Node 子进程调用 `douyin_js/sign_websign.js`。
- 抖音登录态必须是 `scripts\social-login.bat douyin` 保存的 `backend/.browser-profiles/douyin.json`，其中包含 `security-sdk/*` localStorage 与 `sessionid`。
- 生产建议：Bilibili 2–4 QPS + 冷却；抖音一级评论可匿名，但详情/楼中楼账号池需单独管理。
- 包数据：`backend/pyproject.toml` 已加入 `app.platforms.douyin_js` 的 `*.js` / `secsdk/*.js` / `bdms/*.js` package-data。

## 6. Git 记录

- 本地提交：`6875d0a`（feat: land production social comment collection）。
- Gitee `main` 已推送：`6cfdb2e..6875d0a`。
- GitHub `origin` 当前为 SSH 远端，本机 `git@github.com` publickey 不可用，未能推送；需补 GitHub SSH key 或临时用 HTTPS token 推送。
