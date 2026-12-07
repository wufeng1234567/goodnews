# Phase 84 验证记录

## 1. 静态检查、类型校验、单测与生产构建（最终代码后实测全通过）
执行目录：`d:\goodnews\goodnews_ts`

- **`pnpm lint`**：`exit 0`（0 errors；仅 2 条既有无关组件 warning：`CollapsibleCard.vue`、`MarkdownBody.vue`；全仓库非测试文件均满足 `max-lines <= 700`）。
- **`pnpm typecheck`**：`exit 0`（`@goodnews/contracts`、`tsconfig.node.json`、`apps/web` `vue-tsc --noEmit`、`apps/server` 含 `tsconfig.test.json` 全部通过）。
- **`pnpm test`**（`vitest run`）：`exit 0` — **48 个测试文件 / 338 个测试用例全部通过**，0 failed / 0 skipped（耗时 11.53s），包含新增：
  - `apps/server/tests/inspect.test.ts`（4 tests）：`extractInspectQuery` / `inferSentiment`、LLM 结构化合成与 URL 去重缓存/`forceRefresh`、无 Key 及页面失败时的启发式降级、`/api/v1/inspect` 全套路由与 `/inspect/stream` SSE 事件流。
- **`pnpm build`**：`exit 0`（`@goodnews/contracts`、`@goodnews/server`、`@goodnews/web` Vite 生产构建通过）。

## 2. 实时后端 API 联调（`http://127.0.0.1:18610/api/v1`）
- `GET /health` -> `200`（`db: "ok", fts: "ok", llm: "ok"`）。
- `GET /inspect?limit=5` -> `200`（SQLite v19 `item_inspections` 表热加载生效）。
- `POST /inspect`（对 `https://github.com/modelcontextprotocol/servers` 实测）-> `200`：
  - `verdict: "useful_tool"`、`verdictReason: "官方参考实现集合，源码可用但明确非生产就绪"`、`webpageRead: true`、`stepsCount: 4`、`pitfallsCount: 4`、`communityCount: 6`。
- `GET /inspect/by-url` -> `200`，精确命中刚写入记录 `id`。
- `DELETE /inspect/:id` -> `200` `{ deleted: true }`（测试记录已清理）。

## 3. 前端全流程浏览器验收（`http://127.0.0.1:18620`，1280×800）
主机侧 `BROWSER_HOST_FACTS` 验证已访问 `http://127.0.0.1:18620`（`blocked_origins: none`，末帧截图 `browser_evidence/2fc433a0-ca4e-4680-a871-1044ccce6d9f/final_step_16.png`）：
- **侧边栏与 `/` 首页**：侧边栏仅保留 `智能对话` / `信息采集` / `记录与收藏`（无 `信息分析`），首页场景标签含 `避坑核查`。
- **旧路由重定向**：访问 `/diagnose` 自动重定向至 `/collect`。
- **`/collect` 就地分栏鉴定**：卡片按钮已收敛为 `收藏` + `鉴定`（0 个 `核实`/`深挖`）；点击 `鉴定` 后停留在 `/collect`，右侧 `aside[aria-label="AI 鉴定面板"]`（390px 宽，与主栏 587px+303px 总计严格对齐 1280px 无溢出）流式展示 `实用工具` 定性、`实操干货`、`避坑与限制`、`社区实测与口碑`（6 条）以及底部 `收藏条目` / `转智能对话深聊 ↗`。
- **`/history`（记录与收藏）**：4 个标签页为 `收藏夹` / `鉴定记录` / `搜索与汇总` / `评价记录`；点击 `鉴定记录` 可见刚才的鉴定条目并在右侧抽屉回看，点击 `移除` 后恢复空态。
- **稳定性**：全流程控制台报错 `0` 条，HTTP `>= 400` 请求 `0` 条。
