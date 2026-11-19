# 交互摘要（2026-11-19，phase-50）

## 关键提问

1. 多轮对话里，用户已经上传过的文件模型看不到，怎么让 Agent 复用？
2. 文档里抽出来的内嵌图片，算不算"用户上传的文件"？
3. 工具应该返回什么结构，才能复用现成的 `source_list` 卡片？

## AI 方案与结论

### 1. 落库而不是只放内存

- 新建迁移 v6 `session_files` 表，字段：`session_id`、`upload_id`、`kind`、`name`、`mime`、`size`、`url`、`doc_kind`、`description`、`source`、`created_at`。
- 选择落库的原因：会话可以重新加载（`loadSession`），内存索引会丢；后续也可以按会话清理文件。
- `session_id` 外键指向 `agent_sessions(id) ON DELETE CASCADE`，删会话自动清索引。

### 2. 统一用 `source` 表达来源

- 用户单独上传的图片：`source = 'upload'`；
- 用户上传的文档本体：`source = 'upload'`，`description` 取文档文本前 200 字；
- 文档内嵌图片：`source = 'document:<文档名>'`，工具展示时映射为「文档内嵌」。

没有为内嵌图片单独加 `parent_id` 列：当前只需要回答"有哪些图、来自哪个文档"，`source` 前缀足够，避免过度设计。

### 3. 工具设计

- 新增 `list_session_files`，参数只有 `limit`（1–50，默认 20）；
- 返回 `source_list` 块，`platform` 字段复用「用户上传 / 文档内嵌」；
- 工具描述里写明用途：「用于回答『我刚才传了什么』」，让模型在对的时机调用。

### 4. sessionId 的取得与校验

- 前端 `useAgentChat` 导出 `sessionId`，`ChatComposer` 上传时传给 `uploadFile`；
- 后端只接受符合 `ID_PATTERN` 的 `sessionId`，非法值当作未提供，避免脏数据和外键报错；
- 无 `sessionId` 时 `registerFile` 直接 return，上传行为与之前完全一致。

### 5. runtime 体积问题

`AgentRuntime` 已接近 ESLint `max-lines: 700` 上限，新增 `listFiles` 注入会越界。把查询逻辑抽到 `agent/session-files.ts` 的 `readSessionFiles`，runtime 只保留注入代码。