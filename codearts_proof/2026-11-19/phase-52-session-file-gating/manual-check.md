# 验证记录（2026-11-19，phase-52）

## 1. 类型检查

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

## 2. 单元测试

```
$ pnpm exec vitest run
Test Files  29 passed (29)
     Tests  201 passed (201)
```

新增 `apps/server/tests/session-files.test.ts`（8 条）：

```
✓ list_session_files > lists session files with their source
✓ list_session_files > returns an empty list when the session has no files
✓ list_session_files > refuses to run when the user did not ask about session files
✓ list_session_files > runs when the runtime marks the message as a session-file question
✓ shouldListSessionFiles > accepts explicit questions about uploaded files
✓ shouldListSessionFiles > rejects plain attachments or unrelated requests
✓ session file gating in runtime > skips list_session_files when the message only carries an attachment
✓ session file gating in runtime > allows list_session_files when the user asks what they uploaded
```

提示词快照更新：

```
$ pnpm exec vitest run apps/server/tests/prompts.test.ts -u
Snapshots  1 updated
Tests  8 passed (8)
```

## 3. Lint

```
$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

两条为改动前已存在的 warning（`CollapsibleCard.vue`、`MarkdownBody.vue`）。

中间过程曾出现 `runtime.ts` 触发 `max-lines` 的 error，已通过折叠调用参数修复，最终 697 行。

## 4. 构建

```
$ pnpm build
apps/web build: ✓ built in 2.22s
apps/web build: Done
```

## 5. 行为核对

| 场景 | 期望 | 结果 |
|---|---|---|
| 只上传图片、无文字 | 不列会话文件，说明读不了图并要求补文字 | 工具被拒执行，无 `source_list` 块 |
| 「调用我刚刚上传的这个图片」 | 允许查看会话文件 | `shouldListSessionFiles` 命中「上传」 |
| 「这张图是真的吗」 | 不列文件，说明无视觉能力 | 判定为 false |
| 「我刚才传了什么文件」 | 正常列出 | `tool_result.ok === true` |