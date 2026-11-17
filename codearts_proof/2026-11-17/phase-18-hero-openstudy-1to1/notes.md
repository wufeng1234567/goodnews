# Phase 18 过程记录

时间：2026-11-17

## 改动文件

- `apps/web/src/views/chat/index.vue`
  - script：引入 `computed` 与 `OsIcon`；新增 `order`、`visibleSuggestions`、`rotateSuggestions`；suggestions 精简为 `title + text`。
  - 模板：Logo 44 → 标题 → 单行副标题 → 引导语 + 刷新按钮 → 居中快捷询问（圆点 + 单行文本）。
  - 样式：
    - `.hero-logo` 48px → 44px，圆角 13 → 12。
    - `.hero-suggestions-head` 增加 flex 居中、`gap: 8px`、`margin-top: 28px`。
    - 新增 `.hero-refresh`（23×23 圆形）。
    - `.hero-suggestion` 保持 `fit-content`、`max-width: min(100%, 760px)`、`padding: 12px 22px`、`border-radius: 15px`、渐变底/边框、阴影。
    - `.hero-suggestion__text` 改为单行 `white-space: normal; text-wrap: balance`。
    - 移除 old strong/em 两行结构样式。

## 清理

- 删除 4 个临时 Playwright 脚本。

## 说明

- 按用户最新要求 1:1 复刻，因此保留了 OpenStudy 的渐变底、渐变边框与 hover 位移；颜色改为 goodnews 暖色。