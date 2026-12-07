# Phase 83 验证记录

## 1. 静态检查、类型校验、单测与生产构建（最终轮执行，全通过）
执行目录：`d:\goodnews\goodnews_ts`

- **`pnpm lint`**：`exit 0`（0 errors；仅 2 条既有非本阶段组件 warning：`CollapsibleCard.vue`、`MarkdownBody.vue`）。
- **`pnpm typecheck`**：`exit 0`（`@goodnews/contracts`、`tsconfig.node.json`、`apps/server` 含 `tsconfig.test.json`、`apps/web` `vue-tsc --noEmit` 全部通过）。
- **`pnpm test`**（`vitest run`）：`exit 0` — **47 个测试文件 / 334 个测试用例全部通过**，0 failed / 0 skipped（耗时 11.46s），包含新增与扩展用例：
  - `apps/server/tests/bookmarks.test.ts`（4 tests）：`inferBookmarkTag`、`BookmarkService` UTM 去重、`/api/v1/bookmarks` CRUD、`/api/v1/diagnoses` `imageIds` 校验与 `normalizeStage` 视觉 OCR 抽取。
  - `apps/server/tests/monitor.test.ts`（2 tests）：`/api/v1/monitor/status` / `PUT /monitor/config` 持久化、`MonitorService.runNow` 增量去重与 `briefs` 列表。
  - `apps/server/tests/global-triage.test.ts`（12 tests）：含 14 个外网种子源断言及 `parseRedditListing` 解析验证。
- **`pnpm build`**：`exit 0`（`@goodnews/contracts`、`@goodnews/server`、`@goodnews/web` Vite 生产包 `dist/` 打包通过）。

## 2. 实时后端 API 校验（`http://127.0.0.1:18610/api/v1`）
- `GET /health` -> `200`，`checks: { db: "ok", fts: "ok", llm: "ok", graph: "disabled" }`。
- `GET /models/available` -> `200`，返回 34 个网关模型，推荐轻量模型排前（含 `workbuddy/deepseek-v4.1-flash`：`costTier: "flash", recommended: true, vision: true, webSearch: true`）。
- `POST /models/test` -> `200`，`{ ok: true, text: true, tools: true, vision: true, webSearch: true, message: "文本可用 · 工具调用可用 · 视觉可用 · 原生联网可用" }`。
- `GET /global-hot/sources` -> `200`，返回 14 个信源，含新增 `src-openai-blog`、`src-reddit-claude`、`src-reddit-localllama`、`src-reddit-openai`。
- `GET /monitor/status` -> `200`，默认 `{ enabled: false, ... }`。
- `/api/v1/bookmarks` 闭环 -> `POST` 自动归类 `羊毛` (`200`) -> `GET ?tag=羊毛` 命中 -> `PATCH` 更新备注 `qa-ok` -> `DELETE /by-url` 与 `DELETE /:id` 均返回 `{ deleted: true }` (`200`) 并清理测试数据。

## 3. 前端全页浏览器验收（`http://127.0.0.1:18620`，1280×800）
主机侧 `BROWSER_HOST_FACTS` 验证已访问 `http://127.0.0.1:18620`（`blocked_origins: none`，末帧截图 `browser_evidence/55a1bd64-dde4-4f74-b3f8-c145422c295d/final_step_52.png`）：
- `/`（智能对话）：页面加载完整，无控制台报错与 4xx/5xx 请求，`.web-toggle` 数量为 0，仅保留图片上传、模型选择与发送控件。
- `/collect`（信息采集）：`今日速览` 条与 `巡检设置` 折叠表单渲染与切换正常；`全网搜` 频道涵盖 `Reddit` 与 `AI 联网`，结果含 `收藏` / `深挖` / `核实` 按钮；`热点订阅` 信源涵盖 `Reddit` 三个子版块。
- `/diagnose`（信息分析）：`+ 上传图片` 与 `图链` 按钮显示与展开/收起正常。
- `/history`（记录与收藏）：侧边栏与标题为 `记录与收藏`，4 个标签页切换正常，无原始 JSON 泄漏。
- `/settings`（设置）：模型下拉含推荐/视觉/联网能力标注并支持 `手填`/`选列表` 切换，底部多余说明已移除。
