# Phase 104 - Prompt 记录

- 时间：2026-12-06 16:21
- 用户原始需求：
  > 可以
- 承接 Phase 103 架构优化方案，本阶段落地 3 大高 ROI 能力：
  1. **高信噪免登录一手垂直源**：新增 V2EX 公开 API、NodeSeek RSS、Telegram 公开频道预览（`t.me/s/`）及 Reddit `.rss` 免 403 备选通道，并接入热榜与中文攻略检索。
  2. **通用一手深读与精确日期抽取（`POST /api/v1/intel/read-source` + `goodnews_read_source`）**：支持 X、Hacker News（评论树）、GitHub（最新 Release + 热门 Issue 踩坑）、V2EX（帖子与回复）、Telegram（精确时间与正文）及通用网页 HTML `JSON-LD datePublished / meta article:published_time / <time>` 精确日期提取。
  3. **零摩擦运维体验**：`@goodnews/mcp` 探测本地后端不可达时自动后台静默拉起（`windowsHide: true`，无黑框弹出闪烁），并检查/增强免 LLM 自动保鲜机制。
