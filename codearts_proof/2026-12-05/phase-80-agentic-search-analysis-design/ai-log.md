# AI 交互摘要（Phase 80：调研、实测纠偏与最终设计方案）

## 关键纠偏：实测确认 Magpie `workbuddy/deepseek-v4.1-flash` 原生支持 `web_search` 与 `web_fetch`

初轮仅凭 `/v1/models` 元数据与 `/v1/tools/search` 404 误判了网关不支持联网；按用户提示直接对 `http://127.0.0.1:3425/v1/chat/completions` 发起实测后确认：

1. **普通对话（不带 `tools`）**：模型明确回复无联网权限。
2. **携带 `tools: [{ type: "web_search" }]`**：**直接触发 DeepSeek 官方云端联网搜索**（HTTP 200），实时返回 2026-12-03/04/05 的官方发布页（`platform.minimax.io/docs/release-notes/models`）与权威媒体报道（科技日报、中新网、光明网、新浪财经）。
3. **携带 `tools: [{ type: "web_search" }, { type: "web_fetch" }]`**：**直接支持云端抓取指定 URL 正文并总结**（约 7 秒返回 `platform.minimax.io` 发布条目表格）。
4. **内置工具与自定义 `function` 工具原生共存 + 跨轮闭环实测通过**：
   - 同一次请求同时传入 `{ type: "web_search" }`、`{ type: "web_fetch" }` 和自定义 `{ type: "function", ... }`（如 `x_bloggers_digest`）时，模型能按意图自动分流。
   - **第 1 轮调自定义工具拿本地/X 线索 → 第 2 轮 AI 自动触发云端 `web_search` 核查博主传言并指出「开放权重 vs 几周内完整开源」的时间差**，全链路实测 HTTP 200 成功。
5. **`/v1/tools/search` 端点**：Magpie 返回 HTTP 404（因此 `deepseek-tools.ts` 不能直接发到 `3425/v1/tools/search`，必须通过 `/v1/chat/completions` + `tools: [{ type: "web_search" }]` 调用）。

## 现有系统真正需要完善的 4 个短板与升级方案

1. **打通内置联网与读网页工具**：`LlmClient` 支持合并传入 `{ type: "web_search" }`、`{ type: "web_fetch" }` 与系统 `function` 工具（带自动 400 降级兼容普通 OpenAI 兼容模型）。
2. **修复 `AgentRuntime.serializeToolResult` 12k 截断致盲问题**：UI 卡片仍展示全量数据，回传给 LLM 的内容改为紧凑结构化情报单（保留 Top 12~15 条的标题、时间、正文/中文摘要、完整 URL、广告标记），让 LLM 真正看见网址和文本，能够顺藤摸瓜二次 `web_search` / `web_fetch`。
3. **升级「信息分析（Diagnosis）」检索引擎**：在 `diagnosis/search-providers/` 新增基于网关 `web_search` 的结构化检索 Provider（排在 `html-engines` Bing 爬取之前），解决此前找不到官方一手源的问题。
4. **放宽多轮推理上限 + 强制收尾总结 + 修复识图识别**：`runWithTools` 由 3 轮升至 6 轮并在达上限后强制执行一次无工具总结；修复 `client.ts` 读取 `modalities.input` 以识别 `deepseek-v4.1-flash` 视觉能力。
