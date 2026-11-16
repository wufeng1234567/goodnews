# Phase 10 AI 交互记录

时间：2026-11-16

## 定位过程

1. 检查 `apps/web/src/views/chat/components/MessageBubble.vue`：
   - `.message` 原为 `display: flex` + `justify-content`，用户气泡 `.message-content` 虽有 `width: fit-content`，在行 flex 容器中宽度计算不稳定。
2. 对照 OpenStudy `AiChatStream`：
   - `.message.user .message-content` 使用 `width: fit-content` + `min-width: 96px` + `max-width: 78%`；
   - 消息整体采用列布局，用户消息靠右；
   - 复制按钮 `.msg-copy-btn` 规格：`padding: 3px 7px`、`border-radius: 6px`、`font-size: 12px`、图标与文字间距 `3px`。

## 采纳方案

- 把 `.message` 改为列 flex：`flex-direction: column`，用户消息 `align-items: flex-end`，assistant `align-items: flex-start`。
- 用户气泡保留 `width: fit-content; min-width: 96px; max-width: 78%`。
- 消息下方新增 `.message-actions`，复用 `CopyButton`；hover 或键盘聚焦时显示，触屏设备常显。
- 复制内容为 `message.text`：用户消息复制原文，assistant 复制正文（不含深度思考与工具调用）。