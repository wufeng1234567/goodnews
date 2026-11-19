# 交互摘要（2026-11-19，phase-61）

## 设计

拆成两个文件，职责分开：

- `composables/useDialog.ts`：全局单例状态 + Promise API；
- `components/AppDialog.vue`：只负责渲染，挂在 `App.vue` 一次。

### 调用方式

```ts
// 确认
const ok = await confirmAction({
  title: '删除会话',
  description: '删除后无法恢复，确定删除这个会话？',
  confirmText: '删除',
  tone: 'danger'
})
if (!ok) return

// 提示
await alertAction({ title: '导出失败', description: view.error ?? '未知错误' })
```

不需要每个页面维护 `visible` 状态，也不需要把回调层层传下去。

### 为什么用 Promise 而不是事件

调用点是「点击删除 → 等用户决定 → 继续执行」的顺序逻辑。Promise 让这段代码保持线性，事件回调会把逻辑打散到两处。

### 安全默认

- `tone: 'danger'` 时打开后焦点落在「取消」，避免回车误删；
- 普通确认与提示弹窗焦点落在主按钮；
- Esc：确认弹窗视为取消，提示弹窗视为关闭；
- 点击遮罩：确认弹窗视为取消；
- 打开时 `body.overflow = hidden`，关闭或组件卸载时恢复。

### 复用范围

同一个组件支持两种模式：

- `mode: 'confirm'`：取消 + 确认；
- `mode: 'alert'`：只有确认，按钮文案默认「知道了」。

已替换三处原生弹窗：

1. `SessionList.vue` 删除会话（confirm，danger）；
2. `chat/index.vue` 导出失败（alert）；
3. `chat/index.vue` 操作失败（alert）。

## 视觉

- 宽度 `min(420px, 100%)`，小屏下自动收窄；
- 暖纸色卡片 + 14px 圆角 + 柔和投影，和整站一致；
- 危险按钮用 `--os-danger`，不再用浏览器默认蓝；
- 淡入 + 6px 上移，160ms，不做弹跳。

## 没做的部分

- 没有做完整的焦点陷阱（Tab 循环）。当前只有两个按钮，Esc 与默认焦点已覆盖主要场景；如果后续弹窗出现输入框，再补焦点陷阱。
- 没有接入 `dialog` 原生元素，保持与项目现有 Vue 组件风格一致。