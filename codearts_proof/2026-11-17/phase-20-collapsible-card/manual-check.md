# Phase 20 验证记录

时间：2026-11-17

## 静态检查

```text
pnpm --filter @goodnews/web typecheck -> 通过
pnpm --filter @goodnews/web build     -> 成功
```

## 浏览器实测（Playwright + 系统 Chrome，1400×900）

发送“热点 人工智能”，生成热点卡片后：

```text
吸顶:
  position = sticky
  scrollerTop = 52
  headTop = 76
  delta = 24（等于 .chat-messages 的 padding-top，头部贴在内容区顶部）

收起/展开:
  before   height 729, body display block, label 收起
  collapsed height 53,  body display none,  label 展开
  expanded height 729, body display block, label 收起
```

## 结论

- 卡片头部吸顶生效，滚动时收起/展开按钮仍可见。
- 收起后卡片只剩头部（53px），展开恢复完整内容。
- 评论表、热点、评价、导出、来源列表共用同一组件。