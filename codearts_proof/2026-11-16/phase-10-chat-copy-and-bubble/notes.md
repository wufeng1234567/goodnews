# Phase 10 过程记录

时间：2026-11-16

## 改动的文件

- `apps/web/src/views/chat/components/MessageBubble.vue`
  - 引入 `CopyButton`。
  - 模板末尾新增 `.message-actions`，`v-if="message.text"`，用户与 assistant 共用。
  - `.message` 改为列 flex + `align-items`，修复用户气泡实时包裹。
  - 新增 `.message-actions` 样式：默认透明、hover/聚焦显示、触屏常显。

## 复用组件

- `apps/web/src/components/CopyButton.vue`（Phase 9 已创建）
  - 尺寸与 OpenStudy `.msg-copy-btn` 一致：`padding: 3px 7px`、圆角 `6px`、字号 `12px`、图标文字间距 `3px`。
  - 点击后显示「已复制」，2 秒恢复。

## 关键点

- 气泡不包裹的根因是 `.message` 使用行 flex + `justify-content`，用户气泡的 `fit-content` 在主轴空间分配下不稳定；改为列 flex + `align-items: flex-end` 后按内容收缩。
- 复制按钮放在消息内容之外，避免污染气泡内边距；assistant 与 user 共用同一套交互。
- 复制按钮默认隐藏，避免干扰阅读；触屏设备通过 `@media (hover: none)` 常显。

## 实测

- 测试消息「1」：气泡宽度 96px（`min-width` 生效），未再被撑宽。
- 测试消息「你好」：用户与 assistant 复制按钮均存在，assistant 正文长度 83。