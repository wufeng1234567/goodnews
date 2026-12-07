# AI 交互摘要（Phase 81）

## 审查优化与蜂群分工落实

基于 Phase 80 对本机 Magpie `workbuddy/deepseek-v4.1-flash` 原生 `{ type: 'web_search' }` + `{ type: 'web_fetch' }` 的实测结果，进一步排查并补齐 3 个遗漏点后，采用多智能体按模型专长并行落地：

1. **避免内置工具与本地工具重复冲突**：使用支持原生联网的 DeepSeek 模型且开启联网时，下发 `{ type: 'web_search' }` 与 `{ type: 'web_fetch' }`；切换其它非 DeepSeek 模型时才下发本地 `web_search` 与 `read_webpage`（带完整 SSRF 内网 IP 与跳转校验），避免模型混淆。
2. **修复「AI 看不见工具检索细节」盲区**：抽离 `tool-context-digest.ts`，UI 保留全量卡片，回传给 LLM 的 tool result 改用结构化 `<= 14,000` 字情报摘要，完整保留 Top-N 条目的标题、发布日期、摘要、完整 URL 与广告标，让 AI 能够直接依据线索继续深挖或联网核对。
3. **补齐诊断流水线与全网搜盲区**：新增基于网关 `web_search` 的 `llmWebSearchProvider`，插入在 `deepseek-tools` 之后、`html-engines` 之前；遇到不支持 `web_search` 返回 HTTP `400/422` 的模型自动缓存并无感退回 Bing/搜狗或本地工具。同时全网搜「中文攻略」结果偏少时自动调用 `llmWebSearchProvider` 补搜。
4. **放宽闭环上限与前端持久化**：对话工具上限由 3 轮提至 6 轮并在达上限后强制触发无工具最终总结；兼容 Magpie `/v1/models` 的 `modalities.input` 视觉探测；对话输入区新增「联网」开关（状态持久化至 `localStorage`）。
