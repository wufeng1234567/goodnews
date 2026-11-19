# AI 交互摘要（2026-11-17，phase-43）

## 修复

- `.model-select`：从「只 flex-shrink」改为固定 `width: 124px`，由外层负责占位，保证布局不位移。
- `.model-trigger`：去掉 `justify-content: space-between` 与固定 `width`，改为 `gap: 6px` + `max-width: 100%`，按钮宽度贴合内容。
- `.model-trigger__label`：去掉 `flex: 1`，保留 `min-width: 0` 与省略号。

## 效果

- 「本地模型」与 `▾` 之间从两端撑开变成 6px 紧邻；
- 按钮背景块贴合文字宽度，不再是一块很宽的浅色底；
- 外层仍固定 124px，切换模型时右侧发送按钮不会移动。

## 验证

typecheck / lint / build 全绿。