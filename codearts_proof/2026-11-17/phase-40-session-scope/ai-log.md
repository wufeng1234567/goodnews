# AI 交互摘要（2026-11-17，phase-40）

## 修复分三层

### 1. 新增会话级工具 `recall_conversation`

- 只读 `agent_messages` 中当前 `session_id` 的消息；
- `AgentRuntime` 在工具执行时注入 `sessionId` 与 `recall(limit)`，工具层拿不到其他会话数据；
- 返回 `source_list`，标题「当前会话记录」，每条显示「我：…」或「助手：…」。

### 2. `history_query` 明确作用域

- 描述改为「查询全站历史评价记录（跨会话）；不要用它回答‘我刚才问了什么’」；
- 返回标题改为「全站历史记录」，summary 改为「全站历史记录共 N 条」。

### 3. 提示词约束工具选择

`agent.ts` 增加一条：

```
When the user asks what they asked earlier in this conversation, answer from the
conversation history or call recall_conversation. Never use history_query for that;
history_query returns site-wide evaluation records across sessions.
```

## 测试

新增 `recall_conversation never returns other sessions`：

- 先在会话 A 提问「A 的私密问题」；
- 再在会话 B 问「我刚才问了什么？」，mock 模型请求 `recall_conversation`；
- 断言工具返回的 payload 不含「A 的私密问题」，包含「我刚才问了什么」。

## 验证

- 24 文件 / 169 用例通过；
- typecheck / lint / build 全绿；
- `runtime.ts` 合并重复的历史读取逻辑，从 702 行降回 691 行。