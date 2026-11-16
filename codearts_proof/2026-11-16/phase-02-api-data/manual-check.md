# Phase 2 手动验证

时间：2026-11-16

```bat
cd /d D:\goodnews\goodnews_ts
pnpm typecheck && pnpm lint && pnpm test && pnpm build
node apps/server/dist/main.js
```

另开窗口：

```bat
curl http://127.0.0.1:3000/api/v1/health
curl -X POST http://127.0.0.1:3000/api/v1/evaluations -H "Origin: http://127.0.0.1:3000" -H "Content-Type: application/json" -d "{\"content\":{\"type\":\"text\",\"text\":\"示例\",\"author\":\"作者\",\"publishedAt\":\"2026-10-01T00:00:00.000Z\",\"sourceUrls\":[\"https://example.com/a\"],\"hasOriginalMaterial\":true},\"claims\":[{\"text\":\"说法\",\"status\":\"partially_supported\",\"evidenceIds\":[\"e1\"]}]}"
curl "http://127.0.0.1:3000/api/v1/history?limit=5"
curl http://127.0.0.1:3000/api/v1/models
```

预期：

- health 的 db/fts 为 `ok`；
- 评价返回 201，含 `factStatus`、`dimensions`、`overall`；
- history 能看到刚创建的记录；
- models 返回默认 `openai-compatible` / `deepseek-flash`，无 Key 时 `hasApiKey=false`。

数据文件在 `data/goodnews.db`（已 gitignore）。

## 已知问题

- 图谱未启用，报告 `limitations` 含 `graph_unavailable`，属预期。
- 未配置模型 Key 时 `/models/test` 返回“未配置 API Key”。
