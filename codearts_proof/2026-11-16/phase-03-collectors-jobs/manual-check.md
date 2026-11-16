# Phase 3 手动验证

时间：2026-11-16

```bat
cd /d D:\goodnews\goodnews_ts
pnpm build
node apps/server/dist/main.js
```

```bat
curl -X POST http://127.0.0.1:3000/api/v1/comments/fetch -H "Origin: http://127.0.0.1:3000" -H "Content-Type: application/json" -d "{\"url\":\"https://www.bilibili.com/video/BV13ysJ63Eio\",\"maxComments\":5,\"includeReplies\":false}"
```

预期：返回 `content`、`comments`、`totalFetched`、`localContentId`。

```bat
curl -X POST http://127.0.0.1:3000/api/v1/exports -H "Origin: http://127.0.0.1:3000" -H "Content-Type: application/json" -d "{\"targetType\":\"content\",\"targetId\":\"<localContentId>\",\"format\":\"md\"}"
```

等待 1 秒后：

```bat
curl "http://127.0.0.1:3000/api/v1/exports/<exportId>"
curl -o out.md "http://127.0.0.1:3000/api/v1/exports/<exportId>/download"
```

预期：状态 `completed`，下载文件含标题、原链接、采集时间、评论树。

## 已知问题

- 抖音/小红书返回 `CAPABILITY_UNAVAILABLE`，属预期。
- 热点“来源链接”可能仍是 Google 跳转链接，响应里有 `warnings: ["unresolved_source_link"]`。
