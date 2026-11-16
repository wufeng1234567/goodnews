# Phase 7 验证记录

时间：2026-11-16

## 1. 静态检查

```text
pnpm typecheck  -> apps/server / apps/web / packages/contracts 全部 Done
pnpm lint       -> 0 error（仅 MarkdownBody.vue v-html 既有 warning）
pnpm build      -> 后端与前端构建成功
```

相关单测（按文件运行，未重复跑全量）：

```text
apps/server/tests/url.test.ts         6 passed
apps/server/tests/douyin.test.ts      9 passed
apps/server/tests/collectors.test.ts  6 passed
apps/server/tests/api.test.ts         7 passed
apps/server/tests/agent.test.ts      10 passed
apps/server/tests/login-service.test.ts 5 passed
apps/server/tests/platforms.test.ts   7 passed
```

## 2. 三平台真实链接

| 平台 | 链接 | 结果 |
|------|------|------|
| Bilibili | `https://www.bilibili.com/video/BV1oWss6FEkC/` | 自动识别；真实标题；20 条评论；无 warning |
| 抖音 | `https://www.douyin.com/jingxuan?modal_id=7706972902813420838` | 自动识别；20 条（4 条一级 + 16 条楼中楼）；`douyin_detail_unavailable` |
| 小红书 | `https://www.xiaohongshu.com/explore/6a244673...`（xsec_token 已脱敏） | 自动识别；真实标题与作者；一级评论正常；楼中楼受平台风控 |

## 3. 一键全量评论

```text
POST /api/v1/comments/jobs {maxComments: 0}
-> 202 {id, status: queued}
GET  /api/v1/comments/jobs/:id
-> completed, total = 392（含楼中楼）
GET  /api/v1/comments?contentId=...
-> storedTotal = 393
```

差 1 条为历史入库记录，属正常去重结果。

## 4. 智能体

输入只发链接：

```text
https://www.bilibili.com/video/BV1oWss6FEkC/
```

事件序列（节选）：

```text
tool_call collect_comments
tool_result 已采集 Bilibili「...」共 20 条评论
ui_block comment_table
run_finished completed
```

## 5. 小红书楼中楼诊断

- 点击「展开 405 条回复」后确实发出 `/api/sns/web/v2/comment/sub/page?...root_comment_id=...`。
- 随即被重定向到 `website-login/error`，错误码 300013，提示“检测到异常访问，本次访问已被限制”。
- 结论：点击与捕获链路正常，当前受平台风控限制；风控未触发时曾实测拿到 7/7、14/25、19 条子评论。

## 6. 未完成 / 已知限制

- 抖音详情（标题、作者）仍需 `x-secsdk-web-signature`，当前保留占位 + warning。
- 小红书超长回复链（数百条）受风控与虚拟列表限制，可能只加载部分，按 warning 如实提示。
- 截图需用户补充到 `screenshots/` 并打码。
## 7. 追加：详情读取与有头模式验证（2026-11-16 21:50）

- `readNoteFromState` 改为按当前 noteId 精确读取 `noteDetailMap[noteId]`，跳过空 key 与推荐笔记。
- 使用 `XHS_HEADLESS=0` 有头模式实测同一条笔记：仍返回 `xiaohongshu_detail_unavailable`、`xiaohongshu_sub_comments_blocked`，楼中楼仍只有首条。
- 结论：当前账号/IP 仍处于 300013 风控窗口，代码侧无法绕过；默认恢复无头模式，避免每次采集弹窗。
- 用户反馈的 4 条一级评论已正常采集；13 条回复属于子评论接口，需风控解除后才能展开。

## 8. 直连 API spike（22:00）

- 页面确实暴露 `_webmsxyw` 签名函数。
- 直接请求 `/api/sns/web/v2/comment/page` 返回 HTTP 461、业务码 300011（签名校验失败）。
- 复用页面真实请求头（含 `x-s-common`）重放仍为 461；页面自身的评论请求在当前状态下也捕获不到。
- 随后同一条链接实测返回 `AUTH_REQUIRED`：访问被重定向到登录页，说明登录态失效或风控升级。
- 结论：签名直连技术上存在，但需登录与风控恢复后才能验证，当前不承诺可用。
