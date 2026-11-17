# Phase 22 过程记录

时间：2026-11-17

## 改动文件

- `apps/web/src/views/chat/index.vue`
  - `suggestions` 改为 4 条 `{ title }`，删除 `text`。
  - 模板 `@click="onSuggestion(item.text)"` → `@click="onSuggestion(item.title)"`。

## 未改动

- 卡片样式、折叠组件、消息气泡、诊断页。