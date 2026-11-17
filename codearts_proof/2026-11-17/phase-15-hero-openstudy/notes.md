# Phase 15 过程记录

时间：2026-11-17

## 改动文件

- `apps/web/src/views/chat/index.vue`
  - `suggestions` 精简为 `title + text`，去掉长描述。
  - 新增 `visibleSuggestions` / `rotateSuggestions`，支持“换一批”。
  - Hero 模板改为：Logo → 标题 → 两行副标题 → 引导语 + 刷新按钮 → 4 张全宽卡片。
  - Hero 样式改为单列居中 720px；卡片 680px 全宽、53px 高、浅暖底、细边框。

- `apps/web/src/components/OsIcon.vue`
  - 复用已有 `refresh` 图标（无需新增）。

## 清理

- 恢复被误删的 `codearts_proof/2026-11-17/phase-14-hero-compact` 记录。
- 删除临时截图脚本与图片。

## 备注

- 本轮只改欢迎页，不动聊天气泡、输入框与诊断页。