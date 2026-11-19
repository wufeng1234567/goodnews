# 实现记录（2026-11-17，phase-40）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `agent/tools.ts` | `ToolName` 加 `recall_conversation`；`ToolContext` 加 `sessionId` / `recall`；新增工具；`history_query` 描述与文案标注「全站」 |
| `agent/runtime.ts` | 工具执行注入 `sessionId` 与 `recall`；新增 `loadRecentMessages`；`loadHistory` 复用它 |
| `prompts/agent.ts` | 会话记忆类问题禁止用 `history_query` |
| `tests/session-memory.test.ts` | 新增跨会话隔离用例 |
| `tests/__snapshots__/prompts.test.ts.snap` | 按新提示词更新 |

## 二、为什么不让 history_query 按会话过滤

`history_query` 查的是评价记录（`evaluations`），这张表存的是「对某条内容做过哪些评价」，本身没有会话归属，加 `session_id` 需要改评价链路和迁移，而且语义上也不对——评价记录本来就是全局资产。

「我刚才问了什么」问的是**对话**，正确数据源是 `agent_messages`。所以新增 `recall_conversation`，两者职责分开：

- `recall_conversation`：当前会话聊了什么；
- `history_query`：全站做过哪些评价/采集。

## 三、为什么用注入而不是让工具直接查库

`ToolContext` 不暴露 `db`，工具拿不到任意 SQL 能力。runtime 注入一个 `recall(limit)` 闭包，闭包里已经绑定了当前 `sessionId`，工具从类型上就无法查询其他会话，属于结构性防护，而不是靠约定。

## 四、坑

1. **`runtime.ts` 行数超限**：新增方法后到 702 行，触发 `max-lines`。把 `loadHistory` 改成复用 `loadRecentMessages`，降到 691 行。
2. **外部格式化进程反复 touch 文件**：edit 多次报「文件已被修改」，重新 read 后重试。
3. **工具描述也是提示词**：把「不要用它回答我刚才问了什么」写进 `description`，比只改 system prompt 更有效，因为 description 直接参与 function calling 的工具选择。

## 五、已知限制

- `recall_conversation` 只返回文本，不返回当时的卡片内容；
- 历史仍受 20 条上限约束；
- 旧会话没有 `agent_messages` 数据时，`recall_conversation` 返回空列表。