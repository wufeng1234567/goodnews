# AI 交互摘要（2026-11-17，phase-44）

## 修复

- `.model-select`：去掉 `width: 124px`，宽度贴合内容；保留 `flex-shrink: 0` 防止被压缩。
- `.input-bottom-right`：增加 `flex-shrink: 0`，`gap` 从 8px 收紧到 6px。
- `.model-menu`：从 `left: 0` 改为 `right: 0; left: auto`，菜单从按钮右侧向左展开。

## 为什么不会回到「宽度抖动」

`.input-bottom` 是 `space-between`，右侧组整体靠右。模型选择变宽时，是右侧组的左边界向左扩展，发送按钮仍在最右端不动。

之前抖动是因为按钮内部宽度变化会被 `space-between` 的两端对齐放大成左右位移；现在占位由「靠右」约束，不再有空隙。

## 验证

typecheck / lint / build 全绿。