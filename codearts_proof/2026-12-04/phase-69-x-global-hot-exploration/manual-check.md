# 验证记录（真实命令与实测输出，敏感字段已脱敏）

- 验证日期：2026-12-04
- 仓库目录：`D:\goodnews\goodnews_ts`

## 一、静态检查、行数、单测与构建

### 1. 全局类型检查（`pnpm typecheck`）
- 执行结果：退出码 `0`
- 覆盖范围：`@goodnews/contracts`、`tsconfig.node.json`、`apps/web`（`vue-tsc --noEmit`）、`apps/server`（`tsc --noEmit` + `tsc -p tsconfig.test.json`）均显示 `Done`。

### 2. ESLint 与单文件 `< 700` 行约束校验
- 对 Phase 69 新增及修改的 42 个 `.ts` / `.vue` 源文件（含后续加强 `layer1-clean.ts`、`layer3-flash.ts`、`global-triage.test.ts` 后的复测）执行 `pnpm exec eslint`：全部 **0 错误**。
- 行数抽检上限：全量 42 个文件最大行数为 `apps/web/src/api/resources.ts`（`662` 行）、`apps/server/src/agent/runtime.ts`（`636` 行）、`apps/web/src/views/chat/components/BlockRenderer.vue`（`626` 行），`layer1-clean.ts` 为 `292` 行、`layer3-flash.ts` 为 `195` 行、`global-triage.test.ts` 为 `480` 行，全部满足 `< 700` 行约定。

### 3. 全量单元测试（`pnpm test`）
- 最终修改后复跑结果（`vitest run`）：
  - `Test Files  41 passed (41)`
  - `Tests  291 passed (291)`
  - 耗时：`9.87s`
- 新增专项覆盖：`proxy.test.ts`（6）、`x-parser.test.ts`（4）、`platforms.test.ts`（11，含 `x` 凭证/自动认证掩码）、`global-triage.test.ts`（11，含 RSS/Atom/HF/HN 解析、跨源合并、NSFW 硬拦截、96h 过期淘汰、Batch 超时降级与半批拆批恢复）。

### 4. 生产构建（`pnpm build`）
- 执行结果：退出码 `0`
- `@goodnews/contracts`、`@goodnews/server` 与 `@goodnews/web`（`vite build`，140 modules，`3.23s`）全部构建通过。

## 二、开发服务真实端到端联调（`18610` / `18620` / CDP `18630` / 代理 `7897`）

### 1. 基础服务状态
- `GET http://127.0.0.1:18610/api/v1/health` -> `status: "ok"`，`checks: { db: "ok", fts: "ok", llm: "ok", graph: "disabled" }`
- `GET http://127.0.0.1:18620/` -> `HTTP 200`
- `GET http://127.0.0.1:18610/api/v1/global-hot/sources`：
  - 返回 `10` 个启用源（`src-x-ai`、`src-x-trending`、`src-x-news`、`src-x-politics`、`src-hn-ai`、`src-hf-papers`、`src-techcrunch-ai`、`src-verge-ai`、`src-bbc-world`、`src-guardian-world`）
  - `proxy: { enabled: true, serverMasked: "http://127.0.0.1:7897", source: "winreg" }`

### 2. 全量刷新实测（清空 `global_hot_items` 后重新拉取）
- 请求：`POST http://127.0.0.1:18610/api/v1/global-hot/refresh`（`{"includeX":true,"useLlm":true,"limit":40}`）
- 返回统计：
  - `fetched: 272`
  - `kept: 152`
  - `dropped: 118`
  - `flashUsed: true`
  - `xStatus: "ok"`
  - `warnings: []`
- `GET http://127.0.0.1:18610/api/v1/platforms` 中 `x` 条目确认 `hasCookie: true`（仅返回脱敏 `cookieMasked`）。

### 3. 分类查询与筛除透明性实测
- **AI / 大模型 Top 5**（`GET /api/v1/global-hot?category=ai&limit=5`，`totalKept=73, totalDropped=46`）：Top 5 全部为实质模型/行业进展（MiniMax-M4、FT 报导 OpenAI/Anthropic 与 RSA-2048、Anthropic 预训练研究员离职、Qwen4-35B-A3B、工程转型构建 AI 产品），全部达到 `triageMethod: "flash_llm"` 并附中文速览，零色情/引流噪声漏出。
- **国际时政 Top 5**（`GET /api/v1/global-hot?category=politics&limit=5`，`totalKept=40, totalDropped=59`）：涵盖美国 NSA 限制大模型实验室密码学研究、AI 监管政策争论以及 The Guardian 对俄乌/英法外交事件报道，Top 5 同样 100% 具 `flash_llm` 中文速览。
- **已筛除样本核对**（`GET /api/v1/global-hot?status=dropped&limit=5`）：准确记录 96 小时过期淘汰（`内容已超过 96 小时时效窗口`）及 Flash 复筛淘汰的网络玩梗/碎片情绪帖（`Flash复筛：玩梗吐槽无实质信息` 等），可追溯不黑盒丢失。
