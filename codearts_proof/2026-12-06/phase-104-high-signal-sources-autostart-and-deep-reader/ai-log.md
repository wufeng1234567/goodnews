# AI 交互日志（Phase 104）

## 时间
2026-12-06

## 关键提问与架构决策
1. **用户决策**：认可 Phase 103 提出的「不要盲目堆泛网站，聚焦高信噪免登录一手源 + 通用一手深读与精确时间抽取 + MCP 断连静默自拉起」三支柱优化路线，回复「可以」要求直接落地实施。
2. **前置实网探活结果**：
   - `https://www.v2ex.com/api/topics/hot.json` / `latest.json` / `replies/show.json`：`200 OK`，自带 Unix 秒级时间戳、节点分类与评论数。
   - `https://rss.nodeseek.com/`：`200 OK`，自带实时 AI/工具/羊毛讨论与精确发布时间。
   - `https://t.me/s/<channel>`：`200 OK`，静态 HTML 自带 `<time datetime="...">` 与浏览量。
   - `https://hn.algolia.com/api/v1/items/<id>`：`200 OK`，免 Key 返回 HN 帖子正文、积分与树状评论。
   - Reddit `.rss` 返回 `429`、`api.pullpush.io` 超时，故 Reddit 通道保留直连 JSON + 网关联网 + 免 Key `htmlEnginesProvider` (`site:reddit.com`) 三级兜底，不引入不可用死链。
3. **三支柱实施方案**：
   - **支柱一（高信噪免登录一手源）**：新建 `community-sources.ts` 实现 V2EX / NodeSeek / Telegram 解析器与实时检索；将 `src-v2ex-hot` 与 `src-nodeseek-rss` 加入 `GLOBAL_SEED_SOURCES`（共 16 个种子源，自动 `INSERT OR IGNORE` 落库），并将 V2EX/NodeSeek 直连结果置顶注入 `runZhGuidesChannel`；同时针对 V2EX `推广/交易/二手` 节点自动打 `isAdOrReseller: true` 防止中转站广告污染。
   - **支柱二（通用一手源深读 `POST /api/v1/intel/read-source`）**：在 `@goodnews/contracts` 新增 `ReadSourceResult` 契约，在 `source-reader.ts` 按 URL 自动分流 X / Hacker News / GitHub（仓库+Release+热门 Issue、单个 Issue+评论）/ V2EX（主题+回复）/ Telegram（单帖或频道最新消息）/ 任意网页（复用 `readWebpageContent` + `inferExactDateFromTextOrUrl` 补齐精确日期），全入口强制 `isSafePublicHttpUrl` 防 SSRF。
   - **支柱三（MCP 零摩擦体验升级）**：在 `@goodnews/mcp` 客户端实现后端断连静默自拉起（`detached: true`、`stdio: 'ignore'`、`windowsHide: true`，绝不弹黑框，并发请求共享同一拉起 Promise，默认挂载 `apps/server/data-dev`）；新增第 11 个 MCP 工具 `goodnews_read_source`，并同步更新仓库及本机三处 `SKILL.md` 与插件 `AGENTS.md`。

## 实测结论
- 静态与单测门禁全绿：`pnpm lint` 0 错误、`pnpm typecheck` 4 包通过、`52 测试文件 / 360 用例`全绿、`pnpm build` 4 包成功。
- 冷启动实测：在 `18610`/`18600` 均未启动状态下直接通过 Stdio MCP 调用 `goodnews_diagnostics`，约 3.0s 静默拉起后端并挂载真实 `data-dev/goodnews.db`（246 条博主推文、231 条热榜）。
- `goodnews_read_source` 实测覆盖 GitHub 仓库、Hacker News 故事、V2EX 主题+回复、Telegram 公开频道，均返回精确时间与三要素 `sourceCitation`。
