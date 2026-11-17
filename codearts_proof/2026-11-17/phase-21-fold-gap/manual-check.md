# Phase 21 验证记录

时间：2026-11-17

## 静态检查

```text
pnpm --filter @goodnews/web typecheck -> 通过
pnpm --filter @goodnews/web build     -> 成功
```

## 浏览器实测（Playwright + 系统 Chrome，1400×900）

发送“热点 人工智能”，滚动到卡片吸顶位置：

```text
scrollerTop = 52
headTop     = 52
delta       = 0
position    = sticky
background  = rgb(255, 253, 248)  // 不透明
```

## 结论

- 折叠头部与上方导航栏下沿无缝贴合，间隙为 0。
- 头部背景不透明，滚动内容不会透出。