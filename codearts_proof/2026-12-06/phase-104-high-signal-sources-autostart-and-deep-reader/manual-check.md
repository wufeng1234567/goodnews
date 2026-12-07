# 手动与自动化验证记录（Phase 104）

## 1. 全量静态校验、单元测试与构建
执行命令（`d:\goodnews\goodnews_ts`）：
```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```
真实结果摘要：
- `pnpm lint`：Exit 0，`0 errors, 2 warnings`（仅存既有 Vue 组件提示）。
- `pnpm typecheck`：Exit 0，`packages/contracts`、`apps/server`（含 `tsconfig.test.json`）、`apps/mcp`、`apps/web` 全部通过。
- `pnpm test`：Exit 0，**`Test Files 52 passed (52)`，`Tests 360 passed (360)`**（含新增 `source-reader.test.ts` 5 用例及更新后的 `mcp-server.test.ts`、`global-triage.test.ts`）。
- `pnpm build`：Exit 0，4 个子包全部构建成功。

## 2. Live Stdio MCP 端到端实测（含冷启动静默拉起）
1. **冷启动静默拉起验证**：
   - 先停止 `18610` 后端并确认 `18610` 与 `18600` 均未监听（`before18610: false, before18600: false`）。
   - 直接通过 `StdioClientTransport` 启动 `node d:\goodnews\goodnews_ts\apps\mcp\dist\index.js`：
     - `listTools()` 返回全部 **11 个工具**（含 `goodnews_read_source`）。
     - 调用 `goodnews_diagnostics`：触发 `trySilentAutoStart()`（`windowsHide: true` 无黑框），耗时 `3009ms` 后 `after18610: true`，自动挂载真实库 `totalStoredPosts: 246`、`globalHotCount: 231`。
2. **`goodnews_read_source` 跨平台真实 URL 深读验证**：
   - GitHub 仓库 (`https://github.com/Alishahryar1/free-claude-code`)：`ok: true`, `publishedTime: 2026-12-06 10:59`, `metrics: { stars: 77544, forks: 12115, openIssues: 462 }`, `commentsCount: 5`（前 5 个热门 Open Issue 及日期）。
   - V2EX 主题 (`https://www.v2ex.com/t/1262442`)：`ok: true`, `source: V2EX · Claude`, `title: claude pro 被封过程记录，帮排坑`, `publishedTime: 2026-12-05 20:52`, `metrics: { comments: 24 }`, `commentsCount: 10`（首条回复时间 `2026-12-05 21:46`）。
   - Telegram 公开频道 (`https://t.me/s/telegram`)：`ok: true`, `publishedTime: 2026-08-27 03:12`, `metrics: { views: 3020000 }`, `commentsCount: 6`。
   - Hacker News 故事 (`https://news.ycombinator.com/item?id=8863`)：`ok: true`, `title: My YC app: Dropbox - Throw away your USB drive`, `publishedAt: 2007-04-04T19:16:40.000Z`, `points: 104`, `comments: 8`, `firstAuthor: dhouston`。
3. **V2EX / NodeSeek 全局热榜与中文社区检索验证**：
   - 刷新 `src-v2ex-hot` 与 `src-nodeseek-rss` 后查询 `/api/v1/global-hot`：`V2EX=5`, `NodeSeek=5`（实测实时命中 `2026-12-06T08:21:49.000Z | 听说现在能免费薅Grok Ultra？` 等一手动态）。
   - 搜索 `Claude AI`（`channels: ["zh_guides"]`）：命中 3 条高质量 V2EX 技术/避坑帖（如 `2026-12-06 13:32`、`2026-12-05 20:52`），同时 3 条 `V2EX · 推广` 节点广告帖全部被自动标记为 `isAdOrReseller: true`（`promoFlagged=3 cleanV2ex=3`）。
4. **运行态确认**：
   - 最新 Phase 104 后端已作为守护进程稳定运行于 `http://127.0.0.1:18610`（`HEALTH=ok`），未干扰 3000 端口。
