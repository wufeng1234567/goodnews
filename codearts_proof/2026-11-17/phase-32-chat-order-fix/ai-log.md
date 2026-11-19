# AI 交互摘要（2026-11-17，phase-32）

## 第 1 轮：定位根因

读三处：

- `apps/web/src/views/chat/components/MessageBubble.vue`：模板顺序固定为 `ReasoningBlock → MarkdownBody(text) → 工具调用 details → BlockRenderer(blocks) → error`。**所有文本永远在卡片上方**，这是顺序错乱的直接原因。
- `apps/web/src/composables/useAgentChat.ts`：`text_delta` 全部拼进 `message.text`，`ui_block` 全部 push 进 `message.blocks`，两者分离，丢失到达顺序。
- `apps/server/src/agent/runtime.ts:384`：工具执行后额外 `send({ type: 'text_delta', text: outcome.summary })`，把工具摘要当成正文。

结论：这是「前端固定两段渲染 + 后端把工具摘要混进正文」的叠加问题，不是模型输出顺序错。

## 第 2 轮：修复

### 前端：引入有序 parts

- `ChatMessage` 新增 `parts?: ChatMessagePart[]`，元素为 `{ kind: 'text', text }` 或 `{ kind: 'block', block }`。
- `applyEvent`：
  - `text_delta` → 追加到 `message.text`，同时若最后一个 part 是文本则拼进去，否则新起一个 text part；
  - `ui_block` → push 到 `message.blocks`，同时 push 一个 block part。
- `MessageBubble`：assistant 消息改为按 `parts` 顺序渲染；`parts` 为空时回退旧的 text + blocks 渲染（兼容历史数据）。
- 工具调用 details 固定在 parts 之前，作为辅助信息。

### 后端：工具摘要不再进正文

- 删除 `executeToolCall` 里的 `send({ type: 'text_delta', text: outcome.summary })`。
- 工具摘要仍通过 `tool_result` 事件展示在「工具调用 N 次」折叠区。
- 规则规划（fallback）路径保留 summary 文本，但它现在排在 `ui_block` 之后，顺序正确。

### 提示词：约束工具选择

`agent.ts` 新增 `Tool selection` 段：

- 裸断言 / 传闻 / 没有来源材料 → 只调 `analyze_information`，禁止调 `evaluate_content`；
- 只有用户提供具体内容（链接或完整正文）并明确要评价质量时才调 `evaluate_content`；
- 同一输入不重复调同一工具；
- 工具结束后写一段连续最终回复，不要复述原始工具摘要。

## 第 3 轮：验证

- 快照按预期更新（agent.system 正文变化）。
- `function-calling.test.ts` 新增断言：`text_delta` 只出现一次且等于模型最终文本；`ui_block` 索引必须小于 `text_delta` 索引。
- 四条命令全绿。