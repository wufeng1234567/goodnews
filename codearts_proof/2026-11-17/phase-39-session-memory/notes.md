# 实现记录（2026-11-17，phase-39）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `infra/db/migrations.ts` | 新增迁移 v5：`agent_messages` 表与索引 |
| `agent/runtime.ts` | `saveMessage` / `loadHistory` / `buildMessages`；run 保存消息；runWithTools 返回 `{ mode, text }`；answerWithLlm 接入历史 |
| `tests/session-memory.test.ts` | 2 条用例：跨轮记忆、会话隔离 |

## 二、为什么存新表而不是复用 agent_runs

`agent_runs` 只存 `input_text` 和事件流，assistant 的最终回答没有结构化字段，且事件流里混杂 reasoning、tool 区块。单独建 `agent_messages(role, content)` 最直接，查询也简单。

## 三、为什么限制 20 条 / 2000 字

- 20 条约等于 10 轮问答，足以支撑「我刚才说了什么」这类指代；
- 每条 2000 字上限防止早前长回答把上下文撑爆；
- 超出后丢弃最早的，保证最新上下文一定在。

## 四、为什么工具卡片不进历史

历史只存 user 与 assistant 文本。诊断卡、评论表格这类结构化结果体积大，且重新渲染需要完整 payload；把它们塞进上下文会迅速耗尽 token。assistant 文本里已经包含结论，足够模型理解前文。

## 五、为什么 `runWithTools` 要返回 text

之前返回值只表示 `handled/fallback`，没有把模型最终回答带出来，导致无法落库。改为 `{ mode, text }` 后，`run()` 可以在成功路径统一保存。

## 六、坑

1. **user 消息重复**：如果先保存本轮 user、再在 messages 里追加 user，会给模型两条相同提问。`buildMessages` 检查历史最后一条是否已是 user，是则不追加。
2. **`LlmMessage` 的字面量类型**：`history.map` 出来的 `role` 会被推断成 string，需要显式标注返回类型 `LlmMessage[]`。
3. **旧库没有表**：`loadHistory` / `saveMessage` 都包了 try/catch，迁移未跑完时不会阻断回答。

## 七、已知限制

- 历史只覆盖文本，不包含工具调用过程与卡片内容；
- 会话标题仍取首条消息前若干字，长会话不会自动重命名；
- 20 条上限是硬编码常量，后续可做成配置。