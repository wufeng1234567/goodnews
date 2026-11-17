# Phase 21 过程记录

时间：2026-11-17

## 改动文件

- `apps/web/src/views/chat/index.vue`
  - `.chat-messages` padding：`24px 20px 8px` → `0 20px 8px`。
  - 新增 `.chat-messages > .message:first-child, .chat-messages > .run-status:first-child { margin-top: 24px; }`，保留首条消息顶部留白。

- `apps/web/src/components/CollapsibleCard.vue`
  - `.fold-card__head` 背景：半透明 `color-mix` → 不透明 `var(--color-surface)`。
  - 移除 `backdrop-filter: blur(10px)`。

## 影响

- 空状态 hero 使用自身 padding + `margin: auto`，不受影响。
- 折叠/展开逻辑、按钮、内容均未改动。