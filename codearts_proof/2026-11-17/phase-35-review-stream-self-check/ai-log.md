# AI 交互摘要（2026-11-17，phase-35）

## P2 专家审查流式

### 链路

```
review.ts 每位 reviewer 完成 → ctx.onReview(review)
  → DiagnosisService.diagnose(options.onReview)
  → ToolContext.onReview
  → AgentRuntime.executeToolCall 发送 ui_block(review_card)
  → 前端按事件顺序插入卡片
```

### 关键选择

- 不新建 SSE 事件类型，复用 `ui_block`，前端渲染路径与其它卡片一致；
- `review_card` 默认折叠，避免一次性刷出三块长列表；标题直接显示专家名与意见数，用户点开看详情；
- 三位 reviewer 并行，谁先完成谁先出现，顺序不固定但符合「流式」预期；
- 最终 `diagnosis_card` 不展示 reviews（聊天卡片本来就只展示结论与观点），因此不会重复。

### 测试

- pipeline 层：`onReview` 被调用 3 次，reviewerId 集合为 evidence/attribution/redteam；
- runtime 层：mock diagnosis 触发 `onReview`，断言事件流里出现 `review_card` block。

## P3 自查入口

- `PointCard` 用 `point.summary` 生成 Bing 搜索链接，`target=_blank`；
- 不新增后端字段，纯前端计算；
- 「待核实线索」标题改为「自查清单」，与按钮语义一致。

### 验证

- typecheck / vitest 156 用例 / lint / build 全绿。