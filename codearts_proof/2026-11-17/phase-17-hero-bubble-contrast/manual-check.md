# Phase 17 验证记录

时间：2026-11-17

## 静态检查

```text
pnpm --filter @goodnews/web typecheck -> 通过
pnpm --filter @goodnews/web build     -> 成功
```

## 浏览器测量（Playwright + 系统 Chrome，1400×900）

```text
列表: width 560, x 561（居中）
卡片:
  1 width 175, x 561, bg rgb(246,239,230), border rgb(227,214,198)
  2 width 292, x 561
  3 width 175, x 589（缩进 28px）
  4 width 162, x 561
```

## 结论

- 气泡底色与边框已明显可见。
- 列表收窄到 560px 并居中，右侧不再大面积留白。
- 参差宽度（175/292/175/162）保留。