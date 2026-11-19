# 验证记录（2026-11-17，phase-40）

## 1. 会话隔离测试

```
$ pnpm exec vitest run apps/server/tests/session-memory.test.ts --reporter=verbose
 ✓ session memory > passes prior turns back to the model in the same session
 ✓ session memory > keeps sessions isolated from each other
 ✓ session memory > recall_conversation never returns other sessions

 Test Files  1 passed (1)
      Tests  3 passed (3)
```

第三条用例的执行过程：

1. 会话 A 提问「A 的私密问题」；
2. 会话 B 提问「我刚才问了什么？」，mock 模型请求 `recall_conversation`；
3. 工具实际从 `agent_messages` 按 B 的 `session_id` 读取；
4. 断言返回 payload 不含 `A 的私密问题`，包含 `我刚才问了什么`。

## 2. 工具文案变化

| 位置 | 修改前 | 修改后 |
|---|---|---|
| `history_query` 描述 | 查询历史评价记录 | 查询全站历史评价记录（跨会话）；不要用它回答“我刚才问了什么” |
| `history_query` 标题 | 历史记录 | 全站历史记录 |
| `history_query` summary | 共 N 条历史记录 | 全站历史记录共 N 条 |
| 新增 `recall_conversation` | — | 标题「当前会话记录」，只读本会话 |

## 3. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  24 passed (24)
      Tests  169 passed (169)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.46s
apps/web build: Done
exit=0
```

## 4. 需要人工确认

- 在会话 A 问几句后，新开会话 B 问「我刚才问了什么」，应回答「当前会话没有更早的提问」或只列 B 的内容；
- 在同一会话内追问，应能正确引用前文；
- 明确说「查一下我之前的评价记录」时，才应该返回全站记录，并显示「全站历史记录」。

## 5. 变更清单

```
M  apps/server/src/agent/tools.ts
M  apps/server/src/agent/runtime.ts
M  apps/server/src/services/llm/prompts/agent.ts
M  apps/server/tests/session-memory.test.ts
M  apps/server/tests/__snapshots__/prompts.test.ts.snap
?? codearts_proof/2026-11-17/phase-40-session-scope/
```

未提交 commit。