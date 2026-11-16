# Phase 7 过程记录

时间：2026-11-16

## 1. 统一抓取

新增 / 修改：

- `apps/server/src/collectors/url.ts`（新增）
  - `extractFirstUrl`：从分享文案抽取第一个链接并去掉中文标点。
  - `detectPlatformByUrl`：按 hostname 精确匹配，支持 `b23.tv`、`xhslink.com`、`v.douyin.com`、`iesdouyin.com`。
  - `resolveShortUrl` / `normalizeSourceUrl`：逐跳展开短链，最多 5 跳。
  - `containsSupportedUrl`：给 Agent 规划使用。
- `apps/server/src/collectors/index.ts`：`detectPlatform` 改为复用 URL 层。
- `apps/server/src/services/comments/service.ts`：入口先 `normalizeSourceUrl`，再分发 B 站 / 抖音 / 小红书。
- `apps/server/src/collectors/capabilities.ts`（新增）：三平台统一能力矩阵，路由复用。
- `apps/server/src/agent/runtime.ts`：出现支持平台的链接即规划 `collect_comments`；采集超时放宽到 180s。
- `apps/server/src/agent/tools.ts`：工具描述与摘要改为“贴链接自动识别平台”。
- 前端采集页文案、历史页平台筛选同步更新。

## 2. 小红书真实采集

- 重写 `apps/server/src/collectors/xiaohongshu.ts`：
  - 复用已保存登录态（`data/browser-profiles/xiaohongshu`）或 Cookie 注入。
  - 拦截 `/api/sns/web/v1/feed`、`/api/sns/web/v2/comment/page`，滚动触发懒加载。
  - 详情改读 SSR `__INITIAL_STATE__.note.noteDetailMap`（feed 接口已不再返回详情）。
  - 首次实现时只拿到一级评论，后续补楼中楼。

## 3. 一键全量评论

- `POST /comments/jobs` 的 `maxComments=0` 表示不设上限。
- `CommentService.fetchPreview` 增加可配置超时（job 传 0，不固定 180s）。
- `JobRunner` 完成时写入 `contentId` + 内容摘要 + warnings；进度按已采集条数展示。
- 前端 `useCollect` 增加 `collectAll` / `stopJob` / 轮询；采集页新增「获取全部评论」按钮与停止按钮。

## 4. 小红书楼中楼

- 点击「展开 N 条回复 / 展开更多回复」，捕获 `/comment/sub/page`，按 URL 上的 `root_comment_id` 归并。
- 评论区虚拟列表：在顶部先展开一轮，再滚动加载。
- 尝试过“回到顶部逐屏扫描”，实测退化，已回退。
- 最终实测：点击可触发请求，但账号被重定向到 `website-login/error`（错误码 300013），属于平台风控。
- 新增 warning `xiaohongshu_sub_comments_blocked`，前端显示明确原因，不伪造成功。

## 5. 踩坑与修复

- 小红书的 `userInfo` 是 Vue ref，直接读 `guest` 为 `undefined`，需解包 `_rawValue` / `_value`。
- 小红书详情不再来自 `feed` XHR，改读 SSR state，否则标题永远占位。
- 抖音 `RENDER_DATA` 里没有视频详情，标题只能保留占位并返回 `douyin_detail_unavailable`。
- 三平台 `depth` 起始值不一致，前端楼中楼缩进改用 `parentPlatformCommentId`。
- 采集总数之前只算一级评论，现统一按评论树统计（含楼中楼）。

## 6. 记录规则

- 新增根目录与项目目录两份 `AGENTS.md`，强制每次任务更新 `codearts_proof/`。
- 本目录即按该规则补写的示例。

## 提交

- `542252d` 三平台统一抓取
- `528b70d` 一键全量评论
- `1d8db84` 小红书楼中楼展开与风控提示
## 7. 追加修复（21:50）

- 详情：`noteDetailMap` 按 noteId 精确取，避免空 key 导致标题占位。
- 风控：滚动循环检测 `website-login/error` 后立即停止；滚动延迟改为 1.2–2.2s 随机；空闲轮次从 4 放宽到 8。
- 实测有头模式仍返回 300013，确认是平台侧限制；默认恢复无头模式。
- 结论：小红书一级评论可用；楼中楼在风控解除后可自动展开，代码不再需要改动。

## 8. 直连 API 探索与提速（22:00）

- 直连 spike：`_webmsxyw` 存在，但直连返回 461/300011；真实请求头重放无效。
- 当前小红书返回 `AUTH_REQUIRED`（被重定向登录页），需重新登录后再评估。
- 已落地事件驱动等待：滚动后等待 `comment/page` 响应（上限 1.5s），正常路径每轮约 300–600ms。
- 未落地：常驻浏览器上下文、签名直连采集器（等风控/登录恢复后继续）。
