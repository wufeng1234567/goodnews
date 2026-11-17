# Phase 16 过程记录

时间：2026-11-17

## 改动

- `apps/web/src/views/chat/index.vue`
  - 副标题删除 `<br />`，改为一句 `贴一条消息，我帮你找来源、核对原文、标出可疑点。`
  - `.hero-desc` 增加 `white-space: nowrap`，去掉 max-width。
  - `.hero-logo` 44px → 40px。
  - `.hero-suggestions` 增加 `align-items: flex-start`。
  - `.hero-suggestion` 宽度 `100%` → `fit-content`，padding `15px 18px` → `13px 18px`。
  - 新增 `.hero-suggestion:nth-child(3) { margin-left: 28px; }`。
  - suggestions 文案调整：第二条加长，第一条/第三条保持短。

## 影响

- 仅欢迎页视觉；点击行为、输入框、消息气泡、诊断页均未改动。