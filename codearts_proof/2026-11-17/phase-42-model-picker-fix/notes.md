# 实现记录（2026-11-17，phase-42）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/web/src/views/chat/components/ChatComposer.vue` | 固定按钮宽度、label 省略、caret 不压缩、菜单固定宽度、点击外部关闭、label 兜底 |
| `apps/web/src/views/chat/index.vue` | `handleSelectProfile` 乐观更新 + 失败回滚 |

## 二、对齐方案

| 元素 | 修改前 | 修改后 |
|---|---|---|
| 容器 | 无 `flex-shrink` | `flex-shrink: 0` |
| 触发按钮 | `max-width: 220px`（随文字变宽） | `width: 124px` 固定 |
| 文本 | 默认宽度 | `flex: 1; min-width: 0` + 省略号 |
| 箭头 | 可能被压缩 | `flex-shrink: 0` |
| 菜单 | `min-width: 220px` | `width: 240px` 固定 |

124px 足够容纳「DeepSeek 官方」（6 字）加箭头，且不会挤占右侧发送按钮。

## 三、消失问题的根因链

```
切换接口失败
  → catch 里 loadProfiles() 抛错
  → profiles = []
  → activeLabel = profiles.find(...) ?? ''
  → 按钮文字为空
  → 只有 ▾，视觉上像"模型和选择框消失"
```

修复后：

- `activeLabel` 永远有兜底文案；
- 切换先本地生效，失败回滚，不再清空列表；
- 点击外部关闭，避免菜单残留挡住按钮。

## 四、坑

1. **flex 子项默认会被压缩**：`min-width: auto` 时按钮可被压到内容宽度以下，必须显式 `flex-shrink: 0`。
2. **菜单宽度不要跟着 trigger 走**：trigger 124px 装不下 `workbuddy/deepseek-v4.1-flash`，菜单独立 240px。
3. **ESLint/格式化进程会 touch 文件**：编辑前确认已读最新版本。

## 五、已知限制

- 124px 是固定值，未来新增更长的档案名会被省略号截断（hover 有完整提示）。
- 菜单向下空间不足时仍向上弹出，未做边界翻转。