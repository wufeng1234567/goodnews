# Phase 15 验证记录

时间：2026-11-17

## 静态检查

```text
pnpm --filter @goodnews/web typecheck -> 通过
pnpm --filter @goodnews/web build     -> 成功
```

## 浏览器测量（Playwright + 系统 Chrome，1400×900）

```text
hero:  width 720, x 481（水平居中）
title: width 680
desc:  width 460, height 49（两行）
cards:
  1: 680 × 53
  2: 680 × 53
  3: 680 × 53
  4: 680 × 53
```

## 结论

- 4 张卡片统一全宽，间距 12px，不再 fit-content 参差。
- 副标题限制 460px、两行，避免长段落挤在一起。
- 与 OpenStudy 的单列居中和全宽卡片节奏一致。