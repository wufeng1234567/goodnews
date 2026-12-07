# 验证记录（Phase 80 — 实测探针结果汇总）

- 测试目标：`http://127.0.0.1:3425/v1/chat/completions`（模型 `workbuddy/deepseek-v4.1-flash`）
- 测试时间：2026-12-05 16:19 – 16:22

## 实测用例与结果

1. **`1_plain_chat`**（无 `tools`）：
   - HTTP 200，回复明确说明无联网能力（`I don't have web browsing enabled in this conversation`）。
2. **`2_tools_web_search`**（`tools: [{ type: "web_search" }]`）：
   - HTTP 200，成功触发实时联网，返回 2026-12-04 光明网与 2026-12-05 新浪财经关于 MiniMax M4（2.74T / 66B 激活）的真实链接与摘要。
3. **`3_tools_search_endpoint`**（`POST /v1/tools/search`）：
   - HTTP 404（网关不暴露独立 `/v1/tools/search`，联网能力通过 `/v1/chat/completions` 的 `tools` 参数触发）。
4. **`STREAM A_mixed_web_search_and_function_need_web`**（`stream: true`，同时传 `{ type: "web_search" }` + 自定义函数 `x_bloggers_digest`）：
   - HTTP 200，415 条 SSE chunk，流式输出 `reasoning_content` + `content`（科技日报、中国新闻网 2026-12-04 报道链接）。
5. **`B_mixed_web_search_and_function_need_custom`**（同混合工具列表，问关注博主动态）：
   - HTTP 200，准确触发本地自定义函数 `tool_calls: [{ name: "x_bloggers_digest", arguments: "{\"mode\": \"tracked\"}" }]`。
6. **`E_round2_after_custom_tool`**（模拟第 1 轮 `x_bloggers_digest` 返回传言后进入第 2 轮）：
   - HTTP 200，AI 读完自定义工具返回的线索后自动触发云端 `web_search`，核查官方报道并准确指出「开放权重已发布、完整开源在几周内」。
7. **`F_structured_search_hits`**（`tools: [{ type: "web_search" }]` + 严格 JSON 约束）：
   - HTTP 200，成功返回结构化 `hits`，包含官方一手文档 `https://platform.minimax.io/docs/release-notes/models`（2026-12-03）与 `stdaily.com`。
8. **`web_fetch` 专项实测**（`tools: [{ type: "web_search" }, { type: "web_fetch" }]`，读取指定 URL）：
   - HTTP 200（耗时约 7 秒），准确抓回并表格列出 `platform.minimax.io/docs/release-notes/models` 页面发布条目与日期。
