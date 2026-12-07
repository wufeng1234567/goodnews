# 验证与真机验收记录（Phase 70，敏态信息已脱敏）

- 验证日期：2026-12-04
- 仓库目录：`D:\goodnews\goodnews_ts`

## 一、全量静态检查、单测与构建（最终修改 `pipeline.ts` 之后执行）

1. **ESLint & 行数约束校验**：
   - `apps/server/src/services/hot/triage/pipeline.ts` 复检 0 错误；
   - 全量 18 个 Phase 70 新建与修改 `.ts` / `.vue` 源文件通过 `pnpm exec eslint`，单文件均严格 `< 700` 行（最高 650 行，其余主组件均在 150–449 行之间）。
2. **`pnpm typecheck`**：退出码 `0`（`@goodnews/contracts`、`tsconfig.node.json`、`apps/web`、`apps/server` 及测试类型全部 `Done`）。
3. **`pnpm test`**：
   - `Test Files  41 passed (41)`
   - `Tests  293 passed (293)`
   - 耗时：`8.61s`（新增覆盖 [x-parser.test.ts](file:///d:/goodnews/goodnews_ts/apps/server/tests/x-parser.test.ts) 绝对路径 Profile 解析与 Cookie 拆解、[global-triage.test.ts](file:///d:/goodnews/goodnews_ts/apps/server/tests/global-triage.test.ts) 流式回调时序）。
4. **`pnpm build`**：退出码 `0`（`contracts`、`server`、`web` 149 modules `2.67s`）。

## 二、真机服务实时 SSE 流式与零弹窗验收（`18610` / `18620` + 代理 `7897`）

1. **基础状态与扩充元数据**：
   - `GET http://127.0.0.1:18610/api/v1/global-hot/sources`：返回 `10` 个信源、`proxy: { enabled: true, serverMasked: "http://127.0.0.1:7897", source: "winreg" }`，以及 `xAuth: { loggedIn: true, status: "ready", cookieMasked: "gue****Adn9", hasAutoAuth: false, activeLogin: null }`。
   - `GET http://127.0.0.1:18620/`：返回 `HTTP 200`。
2. **全量 SSE 流式刷新（`POST /api/v1/global-hot/refresh/stream`，`includeX: true, useLlm: true, limit: 40`）**：
   - `88ms`：收到 `prepare` / `fetch` 及全部信源 `source_start`；
   - `630ms–1122ms`：TechCrunch AI（+20）、The Guardian World（+40）、BBC News World（+37）、The Verge AI（+10）、HuggingFace Papers（+50）实时推回并附预览标题；`6788ms` Hacker News AI（+30）推回；
   - `1270ms–30762ms`：后台 `--headless=new` Chrome（`18631`）全程无弹窗依次完成 X 4 频道抓取（X AI +23、X Trending +39、X News +2、X Politics +20，共计 `84` 条），结束后核查本机进程表 `chrome.exe`（含 `18630/18631/browser-profiles` 命令行）**零残留进程**；
   - `31551ms`：`triage_done` 先行推送 `visibleItems=40`；
   - `86263ms` / `107035ms`：`flash_batch` 分 2 批共 32 条补全中文速览；
   - `107037ms`：`done` 统计 `{ fetched: 271, kept: 137, dropped: 133, flashUsed: true, xStatus: "ok" }`，`warnings: []`。
3. **最终修复计数校验（`includeX: false, useLlm: false`）**：
   - `TRIAGE_DONE`: `{ fetched: 187, kept: 110, dropped: 76 }`
   - `DONE`: `{ fetched: 187, kept: 110, dropped: 76, flashUsed: false, xStatus: "skipped" }`
   - 确认初筛事件与最终汇总计数 100% 一致，且 `includeX: false` 跳过 X 频道不启动浏览器。

## 三、吸顶折叠头贴合与滚动条修复后复验
- `apps/web/src/views/collect/index.vue`（620 行）、`GlobalHotLiveStrip.vue`（171 行）、`GlobalHotSourcePopover.vue`（185 行）ESLint **0 错误**；
- `pnpm typecheck`：退出码 `0`；
- `pnpm test`：**41 个测试文件全部通过，293 个测试用例全部通过**（`8.44s`）；
- `pnpm build`：退出码 `0`（`apps/web` `3.04s`）。
