# Phase 7 AI 交互记录

时间：2026-11-16

## 关键 Prompt 与 AI 方案

1. **统一抓取方案**
   - 提问：如何参考 Python 版做到“贴地址自动识别平台”？
   - AI 调研结论：Python 版核心是 `detect_platform()` 按域名判断 + 统一 `SocialService.fetch()` 分发；TS 版已有 `detectPlatform`，但缺短链展开、小红书真实采集、能力矩阵不一致。
   - 采纳方案：新增统一 URL 层（抽链接、展开 `b23.tv` / `xhslink` / `v.douyin`、按 hostname 识别），采集服务与 Agent 共用。

2. **小红书实现路线**
   - AI 结论：纯 Cookie + 签名不可行；沿用 Python 版“打开页面拦截自身 XHR”的路线，使用 `playwright-core` + 系统 Chrome/Edge，不下载 Chromium。
   - 实现：捕获 `/comment/page`、`/comment/sub/page`；详情改读 SSR `__INITIAL_STATE__.note.noteDetailMap`（feed 接口已不再返回详情）。

3. **一键获取所有评论**
   - AI 方案：复用已有 `POST /comments/jobs`，`maxComments=0` 表示不设上限；后台任务取消固定 180 秒超时，完成时写入 content 摘要与 contentId；前端轮询进度并拉取入库评论。

4. **小红书楼中楼**
   - AI 方案：点击页面自身的「展开 N 条回复 / 展开更多回复」，让页面发出带签名的子评论请求，再按 `root_comment_id` 合并响应。
   - 实测发现：点击与请求均正常，但当前账号/IP 被重定向到 `website-login/error`（错误码 300013），属于平台风控；已增加专用 warning，避免误判为功能故障。

5. **记录规则**
   - 用户要求让每次任务都读一遍且精简。
   - 采纳方案：在工作区根 `AGENTS.md` 与 `goodnews_ts/AGENTS.md` 写同一份 10 行强制规则，任务开始建目录、提交前补全。

## 截图

`screenshots/` 用于放置采集页、对话页、风控提示等界面截图（需打码）。文件名登记在本节。