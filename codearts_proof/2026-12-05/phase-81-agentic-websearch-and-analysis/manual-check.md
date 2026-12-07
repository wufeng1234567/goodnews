# 验证记录（Phase 81）

- 验证日期：2026-12-05
- 工作目录：`d:\goodnews\goodnews_ts`

## 1. 静态规范、类型检查、测试与构建

1. `pnpm lint` -> Exit 0（`0 errors`，仅 2 条既有无关组件 warning）。
2. `pnpm typecheck` -> Exit 0（`contracts`、`apps/web` `vue-tsc`、`apps/server` 源码与测试配置全通过）。
3. `pnpm test` -> Exit 0，**45 个测试文件 / 325 条测试全部通过**（含 `search-providers.test.ts` 8/8、`function-calling.test.ts` 9/9、`api.test.ts` 7/7、`prompts.test.ts` 8/8）。
4. `pnpm build` -> Exit 0（`@goodnews/contracts`、`@goodnews/server`、`@goodnews/web` Vite 生产产物 176 modules 构建成功）。

## 2. 实机运行态 E2E 验收（`http://127.0.0.1:18610`）

1. **`GET /api/v1/capabilities`**：
   - `models`: `text: available=true (ok)`，**`vision: available=true (ok)`**（已正确识别 Magpie `deepseek-v4.1-flash` 视觉能力）。
   - `search.activeProvider`: **`"llm-web-search"`**（4 个 Provider 顺序与可用性精确匹配）。
2. **`POST /api/v1/diagnoses`**（输入：「网传 MiniMax 发布旗舰模型 M4，参数量 2.74 万亿并已开源」）：
   - HTTP 200，`headline`：「找到 8 条相关材料，其中 1 条来自官方或原始文件，建议核对原文」。
   - `evidence[0]` 成功检索并锁定一手官方文档 `MiniMax Platform`（`https://platform.minimax.io/docs/guides/text-generation`，`sourceTier: "official"`），并附带科技日报、中国新闻网、光明网、每日经济新闻、中国证券网等 7 篇主流媒体报道。
3. **`POST /api/v1/agent/runs`**（`webSearch: true`，问：关注博主 Gemini 干货 + 联网查 Google AI 官方最新政策并附真实链接总结）：
   - HTTP 200，`finishedStatus: "completed"`，`errors: []`。
   - AI 同步触发系统专属工具 `x_bloggers_digest`（抓取 `@zhuxufng154415` 近 7 天 20 条推文）与 `keyword_search`（跨通道抓回 37 条来源），状态条展示「正在分析线索并继续查证」后，结合云端 `web_search` 核对 `https://one.google.com/offer/...` 官方学生 12 个月免费条款，输出 2,277 字有理有据且每条附带真实推文/官网链接的分析答复（测试后已清理临时测试会话）。
