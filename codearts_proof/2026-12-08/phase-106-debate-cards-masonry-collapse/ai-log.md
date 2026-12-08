# Phase 106 AI 诊断与优化方案摘要

1. **根因诊断**：
   - 用户截图对应的「父评 × 楼中楼交锋」区域（[CommentThreadInsightsSection.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/components/CommentThreadInsightsSection.vue)）原先使用 `.cti-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); }`；CSS Grid 默认 `align-items: stretch` 且按行轨道排版，导致当同排某条长篇大论父评出现时，旁边的短评卡片被强行拉伸留出大块空白区域，并且整排下方被推下。
2. **修复方案**：
   - **容器改为 CSS 多列瀑布流**：`.cti-cards` 改用 `columns: 280px 3; column-gap: 8px; margin-bottom: -8px;`（配 `is-single` / `is-pair` 针对 1~2 张卡动态收窄列数避免空列），卡片 `.cti-card` 采用 `display: inline-flex; flex-direction: column; width: 100%; break-inside: avoid; -webkit-column-break-inside: avoid; margin-bottom: 8px;`，实现严格随自身内容包裹高度并由相邻短卡片向上补位。
   - **超长文本默认折叠 + 单卡独立展开**：新增每卡 `expandedMap` 状态与溢出判定（父评 `> 110` 字或 `>= 3` 换行、展示子评 `> 80` 字或 `>= 3` 换行），折叠态压缩连续空行并分别按 4 行 / 3 行截断（`-webkit-line-clamp`），仅对溢出卡片按需渲染紧凑 `展开全文` / `收起` 按钮。
