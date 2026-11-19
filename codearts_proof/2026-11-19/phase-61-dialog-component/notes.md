# 实现记录（2026-11-19，phase-61）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/web/src/composables/useDialog.ts` | 新增：全局单例弹窗状态、`confirmAction` / `alertAction` / `settleDialog` |
| `apps/web/src/components/AppDialog.vue` | 新增：通用弹窗（confirm / alert、danger 样式、Esc、遮罩、滚动锁定、焦点） |
| `apps/web/src/App.vue` | 挂载 `<AppDialog />` |
| `apps/web/src/components/SessionList.vue` | 删除会话改用 `confirmAction`，红色「删除」按钮 |
| `apps/web/src/views/chat/index.vue` | 两处 `window.alert` 改用 `alertAction` |

## 二、关键实现

### 单例状态

```ts
export const dialogState = reactive<DialogState>({
  open: false,
  options: null,
  resolve: null
})
```

`open()` 时如果已有弹窗未关闭，先把上一个 Promise resolve 成 `false`，避免悬挂。

### 焦点与滚动

`watch(dialogState.open)`：

- 打开：锁滚动、监听 Esc、`nextTick` 后聚焦；
- 关闭：恢复滚动、移除监听。

组件卸载时同样恢复，避免弹窗异常关闭后页面无法滚动。

### 多根根节点

`AppDialog` 模板根是 `<Teleport>`，没有额外容器。挂在 `App.vue` 里不参与布局，`fixed` 遮罩覆盖全屏。

## 三、坑与修复

1. **原生 confirm 的标题是域名**
   - 浏览器强制用站点标题，无法改；自研组件后标题改为「删除会话」，并删除「显示」这类浏览器遗留文案。
2. **危险按钮颜色**
   - 原生蓝色没有警示感；改用 `--os-danger`，并在 `tone: 'danger'` 时默认聚焦「取消」。
3. **`window.alert` 是同步阻塞**
   - 替换为 `await alertAction(...)`，调用点本身在 async 函数里，改动很小。
4. **滚动锁定遗漏**
   - 弹窗关闭只改 `open`，如果不恢复 `body.overflow`，页面会卡住；在 watch 的关闭分支与 `onBeforeUnmount` 两处都恢复。

## 四、验证

- typecheck / lint / build 全部通过；
- headless Chrome 实测：右键会话 → 删除会话 → 弹窗出现，文本为「删除会话 删除后无法恢复，确定删除这个会话？ 取消 删除」；
- 截图 `screenshots/confirm-dialog.png`。