# Phase 18 AI 交互记录

时间：2026-11-17

## 读取的 OpenStudy 规格

- `.hero`：`max-width: 760px`，`margin: auto`，`padding: 24px 20px`，`text-align: center`
- Logo：44px
- `.hero-title`：`margin: 20px 0 12px`，30px，650，`line-height: 1.25`
- `.hero-desc`：`max-width: 620px`，14px，`line-height: 1.8`，`text-wrap: balance`
- `.hero-suggestions-head`：flex 居中，`gap: 8px`，`margin-top: 28px`，12px
- 刷新按钮：23×23 圆形，14px 图标
- `.hero-suggestions`：flex 纵向，`align-items: center`，`gap: 10px`，`margin: 12px auto 0`
- `.hero-suggestion`：`width: fit-content`，`max-width: min(100%, 760px)`，`gap: 10px`，`padding: 12px 22px`，`border-radius: 15px`
- 渐变底 + 渐变边框 + 轻阴影，hover 上移 1px
- 圆点：7px，外圈 3px
- 文本：`white-space: normal`，`text-wrap: balance`

## 复刻方式

- 结构、尺寸、间距、对齐全部照搬。
- 颜色替换：
  - 渐变底：#fffdf8 → #fbf5ef
  - 渐变边框：rgba(203,191,174,0.5) → rgba(184,66,45,0.16)
  - 圆点：--gn-accent，光晕 rgba(184,66,45,0.1)
  - hover：暖纸色加深 + 砖红阴影
- 文案保留 goodnews 版本：一句副标题 + 4 条长短不一的快捷询问。
- 新增“换一批”刷新按钮，点击轮换顺序。