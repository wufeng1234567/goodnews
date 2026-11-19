# 交互摘要（2026-11-19，phase-51）

## 关键提问

1. 附件卡片在 `ChatComposer` 和 `MessageBubble` 各写了一份，怎么抽才不破坏现有排版？
2. 预览状态在两处重复，抽 composable 还是抽组件？
3. 每条消息一个 `ImagePreview` 有没有问题？

## AI 方案与结论

### 1. `ChatAttachmentList`：只负责渲染与事件

- props：`attachments`、`removable`、`align: 'start' | 'end'`、`size: 'sm' | 'lg'`；
- emits：`remove(item, index)`、`preview(item)`；
- 关键决策：**对齐和尺寸分开**。第一版让 `align="end"` 同时决定 120×120 大图，语义耦合；复核指出后拆成 `align` + `size`，`MessageBubble` 显式传 `size="lg"`。
- 尺寸用 `is-size-sm` / `is-size-lg` 两个类承接，后续加第三种尺寸不用动父组件。

### 2. `useImagePreview`：只负责状态

```ts
const { previewSrc, previewOpen, openPreview, closePreview } = useImagePreview()
```

- 返回 `previewSrc`、`previewOpen`、`openPreview(item)`、`closePreview()`；
- `closePreview` 同时清空 `previewSrc`，避免 8MB 图片的 base64 字符串在关闭后继续驻留。

### 3. 预览实例上移

- 之前 `ChatComposer` 和每个 `MessageBubble` 各渲染一个 `ImagePreview`，每条消息一个 `document.addEventListener('keydown')`；
- 现在两个组件只 `emit('preview', item)`，由 `views/chat/index.vue` 渲染唯一实例；
- 收益：N 条消息从 N 个实例 + N 个全局监听降到 1 个。

### 4. 复核提出的问题逐条处理

| 问题 | 处理 |
|---|---|
| 气泡内附件间距 6px → 8px 回归 | `size="lg"` 分支 `gap: 6px` |
| `align` 同时控制尺寸 | 拆 `size` |
| `is-start` 空类 | 改为条件类 `{ 'is-end': align === 'end' }` |
| 图片不可键盘触发 | 加 `role="button"`、`tabindex="0"`、Enter/Space |
| `docKind` 显示 `MARKDOWN`/`TEXT` | 映射为 `MD`/`TXT`/`PDF`/`DOCX` |
| `?? '文档'` 对空串不兜底 | 改为 `if (!kind) return '文档'` |
| 删除按 index 可能错位 | 改 `removeAttachment(id)` + `filter` |
| 内嵌文档卡片高度被 64px 覆盖 | `is-size-lg` 下 `height: auto` |
| 模板 if/else-if 链耦合 | user / assistant 拆成独立 `v-if` / `v-else` |
| 旧类名 `.attachments__hint` | 统一为 `.attachments-hint` |
| 新文件无测试 | 补 `useImagePreview` 4 条单测 |