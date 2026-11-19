# AI 交互摘要（2026-11-17，phase-39）

## 实现

1. **新增消息表**（迁移 v5）：
   ```sql
   CREATE TABLE agent_messages (
     id, session_id, role, content, created_at
   );
   CREATE INDEX idx_agent_messages_session ON agent_messages(session_id, created_at);
   ```
2. **运行时读写**：
   - `run()` 开始时 `saveMessage(sessionId, 'user', message)`；
   - 结束时保存 assistant 最终文本（模型回答 / 规则路径最后一条工具摘要）；
   - `buildMessages()` 用 `loadHistory()` 取最近 20 条，拼成 `[system, ...history, 本轮 user]`。
3. **两个调用点接入**：
   - `runWithTools()` 使用 `buildMessages`，返回值从字符串改为 `{ mode, text }`，以便保存回答；
   - `answerWithLlm()` 增加 `sessionId` 参数，同样使用 `buildMessages`。
4. **隔离与容错**：
   - 历史按 `session_id` 过滤，不同会话互不可见；
   - 单条历史截断 2000 字、入库截断 4000 字，最多 20 条；
   - 读写失败静默忽略，不影响本轮回答。

## 真实验证

两轮同一会话：

```
用户：请记住一个数字：42。只回复“记住了”。
用户：我刚才让你记住的数字是多少？
回复：42
```

## 测试

- `passes prior turns back to the model in the same session`：断言第二轮 messages 为 `[system, user1, assistant1, user2]`；
- `keeps sessions isolated from each other`：断言 B 会话追问时看不到 A 会话内容。

## 验证结果

- 24 文件 / 168 用例通过，typecheck / lint / build 全绿。