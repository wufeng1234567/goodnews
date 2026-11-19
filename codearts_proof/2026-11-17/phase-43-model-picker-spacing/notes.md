# 实现记录（2026-11-17，phase-43）

## 改动

| 选择器 | 修改前 | 修改后 |
|---|---|---|
| `.model-select` | `position: relative; flex-shrink: 0` | 增加 `width: 124px` 固定占位 |
| `.model-trigger` | `justify-content: space-between; gap: 4px; width: 124px` | `gap: 6px; max-width: 100%`，无固定宽度 |
| `.model-trigger__label` | `flex: 1` | 去掉 `flex: 1`，保留 `min-width: 0` |

## 为什么这样拆

- **占位与内容分离**：外层固定宽度负责布局稳定，内层按钮按内容伸缩负责视觉紧凑。之前把两者都压在按钮上，才会出现「要么抖动、要么间距过大」的二选一。
- **为什么是 6px**：与箭头 10px 字号匹配，视觉上像「文字 + 紧邻的下三角」，再小会挤在一起。
- **不位移**：切换模型时按钮宽度变化只发生在 124px 容器内部，右侧发送按钮不受影响。

## 已知限制

- 「DeepSeek 官方」比「本地模型」宽，背景块宽度会不同；但容器固定，不影响整体对齐。
- 若未来档案名更长，按钮会在 124px 内用省略号截断，hover 有完整 title。