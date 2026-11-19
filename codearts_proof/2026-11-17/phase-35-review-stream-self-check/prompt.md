# P2/P3 需求与实现（2026-11-17，phase-35）

## 用户需求

1. 专家审查也要能查看，不同专家的结论要能流式输出，用户可随意点击查看。
2. 专家也要支持调用工具。
3. 可以自查的入口。

本阶段完成第 1、3 项；第 2 项在 phase-36。

## P2：专家审查流式输出

- `DiagnosisContext.onReview` + `PipelineOptions.onReview`
- review 阶段每完成一位 reviewer 立即回调
- `ToolContext.onReview` 透传，`AgentRuntime` 转成 `ui_block`（`review_card`）
- 前端 `BlockRenderer` 新增 `review_card`：标题「专家审查 · 证据审查」，副标题意见数，默认折叠、点击展开，展示 severity 标签、意见与建议

## P3：自查入口

- 每张观点卡右侧新增「自查」链接，用观点摘要作为查询词打开 Bing
- 分析卡底部「待核实线索」改名为「自查清单」