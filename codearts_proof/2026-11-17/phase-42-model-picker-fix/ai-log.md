# AI 交互摘要（2026-11-17，phase-42）

## 修复 1：固定宽度，消除位移

- `.model-select` 增加 `flex-shrink: 0`，不再被右侧发送按钮挤压。
- `.model-trigger` 从 `max-width: 220px` 改为固定 `width: 124px`，`justify-content: space-between`。
- `.model-trigger__label` 增加 `flex: 1; min-width: 0; text-align: left`，文字过长时省略号截断。
- `.model-trigger__caret` 增加 `flex-shrink: 0`，箭头不会被压掉。
- 下拉菜单从 `min-width: 220px` 改为固定 `width: 240px`，展开时不再因内容变化。

## 修复 2：文案兜底 + 乐观更新

- `activeLabel` 兜底改为 `active?.label ?? (props.model || '选择模型')`，任何情况下都有文案。
- 父组件 `handleSelectProfile` 改为乐观更新：
  1. 先本地切换 `activeProfile` 与 `modelName`；
  2. 再请求接口；
  3. 失败时回滚到切换前的值，不再清空 `profiles`。
- 新增点击外部关闭菜单（`document` click + `contains` 判断），避免菜单状态卡住。

## 验证

- typecheck / lint / build 全绿；
- 全量 25 文件 / 174 用例通过；
- 该改动为纯 UI 布局与状态处理，无新增单测。