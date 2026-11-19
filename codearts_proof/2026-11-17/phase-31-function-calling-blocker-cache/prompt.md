# 需求记录（2026-11-17，phase-31）

用户新 `/goal`（承接上一轮验收通过后的三点遗留）：

> 真正的 LLM function calling（工具 schema 注入 + tool_calls 解析），当前仍是规则规划
> blocker findings 没有关联到具体观点卡片的角标
> search_cache 只有 TTL 判断，没有物理清理
> 完成这几个

## 拆解

1. **Function calling**：`LlmClient` 支持 `tools` 参数、解析流式 `tool_calls`；`AgentRuntime` 由「规则选意图」改为「模型选工具 + 工具结果回传 + 继续回答」，规则规划保留为降级。
2. **Blocker 角标**：专家审查的 `severity=blocker` finding 按 `target` 聚合到对应观点，卡片上显示「专家阻断 N」。
3. **缓存清理**：`search_cache` 增加物理删除，分析结束后清理过期行。

## 约束（沿用上一轮）

- 不新增依赖（zod 是 v3，没有内置 `toJSONSchema`，需手写转换）。
- 契约只新增可选字段。
- 不自动 commit。