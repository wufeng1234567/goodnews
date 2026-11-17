# Phase 16 验证记录

时间：2026-11-17

## 静态检查

```text
pnpm --filter @goodnews/web typecheck -> 通过
pnpm --filter @goodnews/web build     -> 成功
```

## 浏览器测量（Playwright + 系统 Chrome，1400×900）

```text
副标题: width 680, height 24（单行）
卡片:
  1 采集这条视频的评论                   width 171, x 501
  2 看看最近大家都在聊什么，顺便找找来源   width 288, x 501
  3 评价一条信息的质量                   width 171, x 529（缩进 28px）
  4 回看历史评价记录                     width 158, x 501
```

## 结论

- 副标题保持单行，形成 Logo → 标题 → 一句话的金字塔。
- 气泡宽度随文字变化（171/288/171/158），第三张轻微右移，参差感符合要求。