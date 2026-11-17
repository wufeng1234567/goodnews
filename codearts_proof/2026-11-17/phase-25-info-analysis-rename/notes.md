# Phase 25 过程记录

时间：2026-11-17

## 改动文件

- `apps/web/src/components/AppSidebar.vue`
  - navItems 中 diagnose 的 label 改为“信息分析”。

- `apps/web/src/views/diagnose/index.vue`
  - 页面 `<h1>` 改为“信息分析”。

- `apps/web/src/router/index.ts`
  - diagnose 路由 meta：`title: 信息分析`，`hint: 观点卡片 · 证据链 · 待核实`。

## 未改动

- 路由 path `/diagnose` 与 name `diagnose`。
- 页面功能、诊断卡结构、接口。