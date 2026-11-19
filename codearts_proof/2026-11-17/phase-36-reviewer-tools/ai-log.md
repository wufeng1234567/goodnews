# AI 交互摘要（2026-11-17，phase-36）

## 实现

1. `LlmClient.completeWithTools(messages, tools, signal)`：内部复用 `stream(..., { tools })`，收集正文与 `toolCalls`。
2. `review.ts`：
   - 定义 `SEARCH_EVIDENCE_TOOL`（参数 `query`）；
   - `runReviewer` 改为 loop：最多 `MAX_TOOL_ROUNDS = 2` 轮；
   - 模型请求工具 → 调 `searchWithChain`（limit 5，复用 repo 缓存）→ 结果作为 tool 消息回传 → 继续；
   - 超过轮数后强制用 `complete` 出结论；
   - 单路超时 `REVIEW_TIMEOUT_MS = 45_000`。
3. 三份 reviewer prompt 增加：需要额外证据时可以调 `search_evidence`，最多两次。

## 关键取舍

- **不改主 analyze 流程**：专家工具只发生在 review 阶段，search/fetch/align 不受影响；
- **工具结果裁剪**：每条命中只回 title/url/sourceName/publishedAt/snippet(240)，避免上下文膨胀；
- **并行不变**：三路仍 `Promise.all`，最坏耗时约为「2 轮检索 + 2 轮模型」≈ 40s，而不是三路串行 120s。

## 验证

- 新增用例：mock 模型先请求 `search_evidence` 再返回 findings，断言三条 review 都有结论且未 degraded；
- 全量 157 用例通过，typecheck / lint / build 全绿。