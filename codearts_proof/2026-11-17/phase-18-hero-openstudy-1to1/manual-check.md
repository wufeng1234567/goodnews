# Phase 18 验证记录

时间：2026-11-17

## 静态检查

```text
pnpm --filter @goodnews/web typecheck -> 通过
pnpm --filter @goodnews/web build     -> 成功
```

## 浏览器测量（Playwright + 系统 Chrome，1400×900）

```text
logo: 44px
列表: width 720, x 481（居中）
刷新按钮: 存在
卡片:
  1 width 176, height 45, padding 12px 22px, radius 15px
  2 width 288, height 45, padding 12px 22px, radius 15px
  3 width 176, height 45, padding 12px 22px, radius 15px
  4 width 163, height 45, padding 12px 22px, radius 15px
```

## 对照 OpenStudy

- 容器 760、logo 44、标题 30/650、副标题 14/1.8、head margin-top 28、卡片 padding 12/22、圆角 15、间距 10、圆点 7px，均与 OpenStudy 一致。
- 卡片 `fit-content` 居中排列，宽度随文字变化，符合 OpenStudy 的参差效果。