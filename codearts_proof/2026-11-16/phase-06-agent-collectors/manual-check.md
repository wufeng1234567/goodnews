# Phase 6 手动验证

时间：2026-11-16

## 1. 启动开发模式

双击桌面 `goodnews`（或 `start-dev.bat`），浏览器打开 `http://127.0.0.1:5173`。

## 2. 平台登录态

进入「设置」→「平台登录态」：

1. Bilibili：粘贴浏览器 Cookie（含 `SESSDATA`）→ 保存 → 显示掩码。
2. 抖音：粘贴包含 `sessionid` 的 Cookie → 保存（楼中楼需要）。
3. 小红书：粘贴 Cookie 与 `xsec_token` → 保存。

刷新后掩码仍在；点“清除”后恢复未登录。

## 3. 采集

「手动采集」：

| 平台 | 链接 | 预期 |
|------|------|------|
| Bilibili | 任意视频链接 | 详情 + 一级评论 + 楼中楼，可导出 |
| 抖音 | 视频/分享链接 | 一级评论可采；返回 warning `douyin_detail_unavailable` |
| 小红书 | 笔记链接 | 明确报错 `CAPABILITY_UNAVAILABLE`，不产生假数据 |

## 4. Agent 多步

对话输入：

```text
采集 https://www.bilibili.com/video/BV13ysJ63Eio 的评论，然后评价并导出 Markdown
```

预期依次出现：

1. 评论表格卡片
2. 评价卡片（六维）
3. 导出卡片（可下载）

运行中可点“停止”；失败后可点“重试”。

## 5. 会话恢复

左侧「智能对话」点击任意历史会话：

- 应恢复该会话的用户消息与历次工具卡片；
- 刷新页面后再次点击，仍能恢复。

## 6. 任务断点

```bat
curl -X POST http://127.0.0.1:3100/api/v1/comments/jobs -H "Origin: http://127.0.0.1:3100" -H "Content-Type: application/json" -d "{\"url\":\"https://www.douyin.com/video/<aweme_id>\",\"maxComments\":0,\"includeReplies\":true}"
```

完成后 `GET /api/v1/comments/jobs/<id>` 的 `cursor.cursor` 若有值，可调用：

```bat
curl -X POST http://127.0.0.1:3100/api/v1/comments/jobs/<id>/resume -H "Origin: http://127.0.0.1:3100"
```

## 已知问题

- 抖音详情需 secsdk localStorage，当前返回 `AUTH_REQUIRED`。
- 小红书采集未启用，仅登录态可用。
- 真实抖音一级评论需要有效视频链接；若触发风控会返回 `PLATFORM_BLOCKED`。