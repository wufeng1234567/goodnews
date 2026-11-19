# 实现记录（2026-11-19，phase-51）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/web/src/components/ChatAttachmentList.vue` | 新增：附件列表组件，图片/文档两种分支，`removable`/`align`/`size` |
| `apps/web/src/composables/useImagePreview.ts` | 新增：预览状态机，关闭时释放 src |
| `apps/web/src/views/chat/components/ChatComposer.vue` | 接入组件；删除本地 `.attachments/.attachment*` 样式；删除本地预览实例；`removeAttachment(id)` |
| `apps/web/src/views/chat/components/MessageBubble.vue` | 用户消息附件改用组件；删除本地附件样式；删除本地预览实例；user/assistant 分支拆开 |
| `apps/web/src/views/chat/index.vue` | 渲染唯一 `ImagePreview`，接收两处 `preview` 事件 |
| `apps/web/tests/useImagePreview.test.ts` | 新增 4 条单测 |

## 二、为什么这样改

### 组件边界

`ChatAttachmentList` 不知道「发送」「消息」「删除后做什么」，只做两件事：按 `UploadedFile` 渲染缩略图/文档卡片，把用户操作 emit 出去。父组件决定删除语义与预览归属。

### 为什么 `size` 和 `align` 分开

第一版把两者绑在一起（`align="end"` → 120×120），复核指出「靠右对齐」不应该等于「大尺寸」。拆开后：

- 输入框：`align=start`（默认）+ `size=sm`（64×64）；
- 消息气泡：`align=end` + `size=lg`（120×120，gap 6px）。

### 为什么预览实例上移

`ImagePreview` 在 `onMounted` 里注册 `document.addEventListener('keydown')`。每个 `MessageBubble` 渲染一个实例，等于每条消息一个全局监听。上移到 `index.vue` 后只有一份。

## 三、坑与修复

1. **`gap` 从 6px 变 8px**：组件把 `gap: 8px` 写死，气泡内原来的 6px 没有承接方。复核指出后加 `.attachments.is-size-lg { gap: 6px }`。
2. **`align="end"` 的文档卡片仍是 64px 高**：基础规则 `.attachment__doc { height: 64px }` 会覆盖，字段多时被压扁。`is-size-lg` 分支补 `height: auto`。
3. **scoped 样式能否命中子组件根元素**：`ChatAttachmentList` 是单根组件，Vue 3 会把父组件的 scope id 加到根节点，`.attachments-row { padding }`、`.message-attachments { margin-top }` 均生效；构建产物 CSS 中确认存在 `[data-v-*]` 选择器。前提是保持单根。
4. **模板 if/else-if 链**：原来「user 有附件」和「assistant 全部内容」共用一个 if 链，靠「user 不需要 assistant 分支」的隐含前提成立。改成 `<template v-if="user">` / `<template v-else>`。
5. **删除多余空行**：删除本地 `ImagePreview` 后模板尾部多出空行，触发 `vue/multiline-html-element-content-newline` warning，已清理。
6. **新文件 CRLF**：仓库既有 Vue 文件为 LF，新增文件在 Windows 下写入为 CRLF；`eslint` 不报，`prettier --check` 会报。归入后续统一格式化，不在本轮扩大改动面。

## 四、验证

- `apps/web/tests/useImagePreview.test.ts`：4 条（初始态、打开、关闭并释放、切换图片）。
- 全量：28 个测试文件、193 条用例通过。