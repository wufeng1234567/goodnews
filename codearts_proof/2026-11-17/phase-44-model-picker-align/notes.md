# 实现记录（2026-11-17，phase-44）

## 改动

| 选择器 | 修改前 | 修改后 |
|---|---|---|
| `.model-select` | `position: relative; width: 124px; flex-shrink: 0` | 去掉固定宽度，仅保留 `position: relative; flex-shrink: 0` |
| `.input-bottom-right` | 与左侧共用 `gap: 8px` | 单独 `gap: 6px; flex-shrink: 0` |
| `.model-menu` | `left: 0` 向右展开 | `right: 0; left: auto` 向左展开 |

## 布局推导

```
.input-bottom (space-between)
├── input-bottom-left  (清空按钮 + 提示，可被压缩)
└── input-bottom-right (靠右，flex-shrink: 0)
    ├── model-select   (宽度 = 文字 + 箭头，约 70-95px)
    └── send-btn       (固定 32px 左右)
```

- 右侧组整体贴右，发送按钮右边缘固定；
- 模型选择宽度变化只会让右侧组的左边界移动；
- 两者间距恒为 6px。

## 菜单方向

触发按钮在输入框右下角，菜单如果向右展开必然超出容器。改为 `right: 0` 后，菜单右边缘与按钮右边缘对齐，向左展开 240px，完全落在输入框内部。

## 已知限制

- 菜单固定 240px，若未来档案名超长仍会省略（hover 有 title）；
- 窄屏（<360px）时菜单可能超出左边界，暂未做翻转逻辑。