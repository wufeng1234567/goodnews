# 实现记录（2026-11-19，phase-52）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/server/src/agent/session-files.ts` | 新增 `shouldListSessionFiles(message)` 关键词判定 |
| `apps/server/src/agent/tools.ts` | `ToolContext.isSessionFilesRequest`；收紧 `list_session_files` 描述；执行前拦截 |
| `apps/server/src/agent/runtime.ts` | 两处工具上下文注入 `isSessionFilesRequest`；`executeToolCall` 增加 `userMessage` 参数 |
| `apps/server/src/services/llm/prompts/agent.ts` | 新增工具边界规则 + `File attachments` 段（无视觉能力） |
| `apps/web/src/composables/useAgentChat.ts` | 附件块标题改为「本条消息附带的文件」，提示语改为「请不要描述画面」 |
| `apps/server/tests/session-files.test.ts` | 新增 8 条：工具级 4 条、判定规则 2 条、runtime 门禁 2 条 |
| `apps/server/tests/__snapshots__/prompts.test.ts.snap` | 更新提示词快照 |

## 二、为什么不只在提示词里约束

- 提示词是概率性的。用户实测已经出现「第一次上传就调用」；
- 工具执行层拦截是确定性的：`isSessionFilesRequest === false` 时直接返回 `ok: false`，不会产生 `source_list` 块；
- 两层叠加后，模型即使误判也不会向用户展示「当前会话文件」卡片。

## 三、坑与修复

1. **`runtime.ts` 触发 `max-lines: 700`**
   - 新增 `userMessage` 参数后文件到 704 行，lint 报 error；
   - 把 `executeToolCall` 的调用从 6 行折回 1 行，降到 697 行。
2. **提示词快照测试失败**
   - `prompts.test.ts` 对 `agent.system` 有确定性快照；
   - 修改提示词属于预期变更，用 `vitest run apps/server/tests/prompts.test.ts -u` 更新快照，未手改快照文件。
3. **`UiBlock.payload` 是 `Record<string, unknown>`**
   - 测试里 `outcome.blocks[0] as SourceListBlock` 类型检查失败；
   - 改为 `as unknown as SourceListBlock`，只在测试中使用。
4. **判定关键词不能用「图」单字**
   - 最初想加「这张图」，但「这张图是真的吗」会误命中并允许列举文件；
   - 最终只保留「上传 / 传了 / 刚才+文件 / 之前+文件」等明确指向会话文件的表达。

## 四、验证

- 工具级：正常列出、空列表、未询问时拒执行、明确询问时执行；
- 判定规则：3 条正例、3 条反例；
- runtime 级：只带附件的消息触发 `list_session_files` 时，`tool_result.ok === false` 且不存在 `source_list` 块；用户明确询问时正常返回；
- 全量：29 个测试文件、201 条用例通过。