# 验证与端到端实测记录（Phase 74）

## 1. 静态检查、全量单测与构建（定稿后实测）

执行目录：`d:\goodnews\goodnews_ts`

1. **`pnpm typecheck`**：退出码 `0`（`contracts`、`web`、`server` 全通过）。
2. **`npx eslint`**（校验本轮全部 11 个新增与修改 TS/Vue 文件）：退出码 `0`（0 errors / 0 warnings）。
3. **`pnpm test`**：`Test Files  43 passed (43)` | `Tests  307 passed (307)`（含 `keyword-search.test.ts` 7/7 通过）。
4. **`pnpm build`**：`contracts`、`server`、`web`（Vite 158 模块，`3.79s`）全量构建退出码 `0`。

## 2. 实时端到端实测（连接运行中的 `18610` 开发服务器）

请求：`POST http://127.0.0.1:18610/api/v1/search/stream`（`query: "gemini 免费", scope: "overseas"`）

- HTTP `200 text/event-stream; charset=utf-8`，总耗时 `51.23s`，返回记录 ID：`8960ebc9-52d0-4c27-8103-9befda4d3d03`。
- 切词与检索计划（`4.23s`）：
  - `intent: "deals"`、`keywords: ["gemini", "免费"]`
  - `xZhQuery: "gemini 免费 -filter:replies"`、`xEnQuery: "gemini free -filter:replies"`、`githubQuery: "gemini free"`、`hnQuery: "gemini free"`（彻底无「海外/最新/动态」冗余占位词）。
- 各通道实出结果：
  - `github`（`5.33s`）：`ok count=8`（Top3 为 `xtekky/gpt4free`、`router-for-me/CLIProxyAPI`、`open-free-llm-api/awesome-freellm-apis`，不再误返 `prompts.chat`/`langchain`）。
  - `hn`（`9.88s`）：`ok count=10`（全部为近 180 天最新讨论，含 2026-11 Google Gemini Tasks Free / Decision 1 Free / 2026-10 调整讨论）。
  - `x`（`23.56s`）：`ok count=41`（含 `@GeminiApp` 官方推文、免费课程领 3 月 Pro、学生认证 1 年等）。
- 提炼清单输出（`5` 条高信噪比要点 + 68 字精准综述 + 最多 3 个具名来源链接）：
  - 综述：「gemini 免费渠道有 AI Studio、免费 Tasks、证书课程领 3 个月 Pro 与学生认证；但 12/1 起免费/学生/0 刀试用高级模型权限被取消，需先验证。」
  - 每条方法均附带具名可点击来源（`HN 讨论`、`X @GeminiApp`、`X @iiamjeph`、`X @Tajudeen`、`xtekky/gpt4free`）。
- 历史按 ID 回查验证：`GET /api/v1/search/8960ebc9-52d0-4c27-8103-9befda4d3d03` 返回 HTTP `200`。
