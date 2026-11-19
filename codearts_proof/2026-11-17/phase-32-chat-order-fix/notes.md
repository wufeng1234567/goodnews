# 实现记录（2026-11-17，phase-32）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/web/src/types/agent.ts` | 新增 `ChatMessagePart`，`ChatMessage.parts?` |
| `apps/web/src/composables/useAgentChat.ts` | `text_delta` / `ui_block` 同步维护 parts；`append` 初始化 `parts: []` |
| `apps/web/src/views/chat/components/MessageBubble.vue` | assistant 按 parts 顺序渲染，保留旧数据回退分支 |
| `apps/server/src/agent/runtime.ts` | 删除工具执行后的 `text_delta(summary)` |
| `apps/server/src/services/llm/prompts/agent.ts` | 新增 `Tool selection` 段 |
| `apps/server/tests/function-calling.test.ts` | 新增「卡片先于文本」「正文只含模型文本」断言 |
| `apps/server/tests/__snapshots__/prompts.test.ts.snap` | 按新提示词更新快照 |

## 二、为什么用有序 parts 而不是调整固定顺序

只把 `MarkdownBody` 挪到 `BlockRenderer` 之后，能解决「最终文本在卡片下方」，但仍无法表达「模型在工具调用中间说了一句话」这种真实顺序。用户明确要求「llm 输出出来的内容顺序不能被改变」，有序 parts 是唯一能如实还原事件流的结构。

parts 只做追加，text 增量合并到最后一个 text part，保证流式打字效果不被打断。

## 三、为什么保留 `message.text`

- 复制按钮需要一个完整文本；
- 重试逻辑依赖 `message.text` 找上一个用户消息；
- 历史回放、错误重试都不需要改。
`text` 与 `parts` 是「聚合视图 + 有序视图」的关系，互不冲突。

## 四、为什么工具摘要要从正文移除

工具 summary 是给「工具调用」折叠区看的结构化结论，不是模型对用户的回答。混进 `text` 会导致：

1. 正文开头出现「未找到可追溯来源……找到 8 条观点……」这类重复结论；
2. 复制按钮复制出一堆工具摘要；
3. 模型最终回复看起来像拼接文本。

移除后，正文只由模型文本构成；工具摘要仍在折叠区可见。

## 五、为什么提示词要加工具选择约束

用户只给了一句断言，模型调了 `evaluate_content`，产出了六维评价卡与评分维度。这违背产品「不做评分、不做真假判断」的定位。

约束的核心是「有没有材料」：

- 裸断言（无链接、无作者、无正文）→ 只能做溯源分析；
- 有具体内容 → 才可以做质量评价。

## 六、坑

1. **`parts` 与 `blocks` 双写**：两者必须同时维护，否则复制/回退分支会不一致。已在 `applyEvent` 里成对处理。
2. **快照错位**：改提示词后快照不是简单「1 failed」，而是 1 failed + 6 obsolete（快照按索引命名），需要用 `-u` 更新而不是手改。
3. **外部格式化进程**：多次 edit 报「文件已修改」，重新读取后再改。
4. **前端无单测**：顺序逻辑靠 `typecheck + build` 与后端事件顺序断言覆盖，真实浏览器效果需要用户重启后端后验证。

## 七、验证边界

- 后端事件顺序已由 `function-calling.test.ts` 断言；
- 前端渲染无自动化测试，需人工确认；
- 3100 后端由 `tsx watch src/main.ts` 启动，改动会自动重启；5173 由 Vite HMR 自动更新；**两者都不需要手动重启**（此前误判为需要重启，已纠正）。

## 八、追加修复：工具状态文案中文化

用户在聊天顶部看到「正在调用 analyze_information」，这是运行状态提示直接把内部工具标识符暴露给了用户。

修复：

- `ToolDefinition` 增加 `label`（中文动词短语）；
- 运行状态改为「正在${label}」，`analyze_information` → 「正在分析信息来源」；
- `tool_call` / `tool_result` 事件携带可选 `label`，前端工具折叠区显示中文，`title` 保留内部原名；
- 7 个工具的中文名：采集评论 / 获取热点 / 评价内容质量 / 导出报告 / 查询历史记录 / 读取模型配置 / 分析信息来源。

历史会话里的事件没有 `label`，前端回退显示原工具名，不会报错。