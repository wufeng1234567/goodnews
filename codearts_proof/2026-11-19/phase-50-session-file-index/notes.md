# 实现记录（2026-11-19，phase-50）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/server/src/infra/db/migrations.ts` | 新增 v6 迁移：`session_files` 表 + `(session_id, created_at)` 索引 |
| `apps/server/src/agent/session-files.ts` | 新增 `readSessionFiles(db, sessionId, limit)`，表不存在时返回 `[]` |
| `apps/server/src/agent/tools.ts` | 新增 `list_session_files` 工具与 `ToolContext.listFiles` |
| `apps/server/src/agent/runtime.ts` | 两处工具上下文注入 `listFiles` |
| `apps/server/src/api/routes/uploads.ts` | 接收 `sessionId`；`registerFile` 登记图片/文档/内嵌图片 |
| `apps/server/src/app.ts` | `uploadRoutes(instance, env.DATA_DIR, db)` |
| `apps/web/src/api/resources.ts` | `uploadFile(file, sessionId?)`，仅在有值时传 `sessionId` |
| `apps/web/src/composables/useAgentChat.ts` | 导出 `sessionId` |
| `apps/web/src/types/agent.ts` | `attachments` 改用 `UploadedFile` 导入 |
| `apps/server/tests/uploads.test.ts` | 新增「上传写入会话文件索引」用例 |

## 二、为什么这样拆

- **查询单独成文件**：`runtime.ts` 有 `max-lines: 700` 约束，新增注入会超限；`session-files.ts` 只有 25 行，职责单一。
- **`src` 用 `try/catch` 兜底**：迁移在启动时执行，但测试或旧库可能缺表；返回空数组比抛错更稳。
- **`registerFile` 而不是在路由里重复 SQL**：图片、文档、内嵌图片三条路径都要登记，抽一个函数避免三份 SQL。
- **`description` 截断 500 字**：数据库不存整篇文档，只存可读摘要，避免库膨胀。

## 三、坑与修复

1. **外键约束**：`session_files.session_id` 引用 `agent_sessions`，测试里必须先插入会话行，否则 `FOREIGN KEY constraint failed`。
2. **测试的 Origin 校验**：上传接口受全局 `plugins/security.ts` 的 Origin 校验保护，`app.inject` 必须带 `headers: { origin: 'http://localhost:5173' }`，否则直接 403。
3. **`INSERT OR REPLACE` 与随机 id**：`id` 每次都是 `randomUUID()`，`OR REPLACE` 实际不会覆盖旧行；它只是让重复 key 时不报错，这里保留是为了幂等语义可读。
4. **`sessionId` 可能是空串**：前端 `sessionId ?? undefined` 后仍可能是 `''`，后端用 `ID_PATTERN` 校验统一挡掉，避免把空串写进外键。
5. **会话尚未创建时上传**：首条消息前用户就可能传图，此时没有 `sessionId`，只落文件不登记索引；这是预期行为，不是 bug。

## 四、验证

- 上传接口新增用例：插入会话 → 上传 PNG → 断言 `session_files` 有 1 行且 `source = 'upload'`。
- 全量：28 个测试文件、193 条用例通过。