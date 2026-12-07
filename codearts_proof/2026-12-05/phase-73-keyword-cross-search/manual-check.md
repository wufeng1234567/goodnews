# 验证与端到端实测记录（Phase 73）

## 1. 静态检查、全量单测与构建（最终代码定稿后实测）

执行目录：`d:\goodnews\goodnews_ts`

1. **`pnpm typecheck`**：退出码 `0`（`contracts`、`web`、`server` 三端全通过）。
2. **`npx eslint`**（校验全部 23 个新增与修改文件）：退出码 `0`。
3. **`pnpm test`**：`Test Files  43 passed (43)` | `Tests  306 passed (306)`（含 `keyword-search.test.ts` 6 项、`prompts.test.ts` 8 项、`agent.test.ts` 12 项）。
4. **`pnpm build`**：`contracts`、`server`、`web`（Vite 155 模块，`5.78s`）全量构建退出码 `0`。

## 2. 实时端到端实测（Fastify HTTP + SSE + `data-dev/goodnews.db`）

### Test A：`POST /api/v1/search/stream`（`query: "Google Gemini AI Pro 学生认证 免费 低价跨区", scope: "all"`）
- HTTP `200 text/event-stream; charset=utf-8`，总耗时 `51.24s`。
- 过程时间线：
  - `5.97s`：Flash 完成多通道检索词拆解（`intent=deals`）。
  - `6.82s`：`domestic_news` 返回 `18` 条报道，`zh_guides` 返回 `9` 条中文攻略。
  - `27.49s`：`x` 返回 `43` 条真实中英文推文（`xStatus: ok`，`github` / `hn` 因 Flash 判断聚焦区域账单与学生认证而跳过）。
  - `51.24s`：Flash 提炼完成（共 `70` 条原始结果，自动标出 `2` 条代过广告，提炼出 `7` 条带来源链接的可实操方法，含：Google 官方活动条款页 3 个月试用、完成 Google 免费证书课程免学生证领 3 个月 Pro、美/阿联酋等区学生认证 1 年、台湾地区选校+日本区绑卡等及闲鱼清退风险提醒）。

### Test B：`POST /api/v1/search/stream`（`query: "DeepSeek 豆包 通义千问 智谱 最新 活动", scope: "domestic"`）
- HTTP `200 text/event-stream; charset=utf-8`，总耗时 `18.85s`。
- 海外渠道（`x` / `github` / `hn`）严格跳过，`domestic_news` 返回 `18` 条国内 AI 厂商最新新闻（含 DeepSeek 风险管理政策、Harness 开发者预览、华为昇腾+DeepSeek、豆包、智谱、MiniMax M4），提炼出 `7` 条核心要点。

### 历史持久化验证（`GET /api/v1/search/history`）
- HTTP `200`，成功返回以上 2 条持久化记录（`7m/70i` 与 `7m/18i`）。
