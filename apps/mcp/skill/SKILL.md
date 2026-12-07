---
name: goodnews-intel
description: >-
  Use GoodNews MCP tools for multi-source tech/AI/deals/X intelligence gathering,
  no-login tweet & GitHub Issue/PR batch deep reading, safe screenshot caching/inspection,
  FTS5 local memory recall, curated hot-feed briefings, and closed-loop telemetry self-iteration.
  Activate whenever the user asks for external AI/product/deals research, troubleshooting/error-code fixes,
  X/Reddit/HN/V2EX/Linux.do/Telegram verification, or GoodNews pipeline diagnostics.
---

# GoodNews MCP 情报工作流与自我迭代规范

GoodNews 专注于**高信噪多源数据采集、免登录一手源批量深读（文 + 图 + 评论 + 1 跳外链）、安全本地图床缓存、本地 FTS5 记忆沉淀与遥测自愈**；分析综合、看图核验与决策建议完全由你（宿主 Agent + 自身模型）完成，实现「情报底座」与「智能体分析」零重复成本协同。

## 0. 双引擎协同原则（绝不阻断宿主自带 WebSearch）

- **互补而非替代**：GoodNews 是「基础多源采集与 X/社区/深读/记忆底座」，**绝对不要**因为挂载了 GoodNews 就禁用或跳过宿主模型自身携带的 `search_web` / `web_search` 能力。
- **分工协同（推荐并行调用）**：
  - **宿主自带 WebSearch（快定位）**：适合秒级精准定位特定 GitHub 仓库（如 `site:github.com`）、官方文档、最新公告，或补足受限站点原帖。
  - **GoodNews MCP（底座 + 批量深读 + 安全提图 + FTS5 记忆）**：负责免登录 X 重点博主库、Reddit 零 403 子版块与单帖画廊深读、GitHub 仓库+实时 Issue/PR 召回与截图提取、V2EX 精准节点与 Linux.do / NodeSeek / Telegram 极客社区、通用免登录批量深读（`goodnews_read_source` 支持 `urls=[...]` 一次并发深读 1~6 条，保留最高 25~30 楼结构化评论、按含金量排序的 X 作者追评、全平台原图直链与一键落盘）、本地 SQLite FTS5 历史深读秒查（`goodnews_memory_search`），以及长期书签与自我迭代遥测。
  - **联动回流**：宿主 WebSearch 定位到的高价值推文、GitHub Issue/PR、HN/V2EX/Telegram 帖子或无日期博客 URL，可直接打包喂给 `goodnews_read_source(urls=[...])` 一次性深读原文、截图、评论踩坑与精确发布日期（读完自动沉淀进本地 FTS5 记忆库）。

## 1. 两层渐进式取证（控本高精）

1. **第一层：紧凑召回线索 + 本地记忆秒查**
   - 排查报错 / 复盘曾调研过的产品：可并行调用 `goodnews_memory_search`（毫秒级检索本地已沉淀的一手深读库）与 `goodnews_search`（默认关闭内置 LLM，同步召回 X、Reddit 零Key快搜、GitHub 仓库+Issue/PR、HN、V2EX 节点与 Linux.do/NodeSeek）。
   - 定向看前沿大V / 羊毛实操号近况：调用 `goodnews_x_posts`；发现最近没抓新数据时，先调 `goodnews_x_refresh` 免登录增量刷新。
   - 每日资讯流 / 社区热度：调用 `goodnews_hot_feeds`（可选 `global` 或 `domestic`）。
2. **第二层：按需批量深读全文 + 1 跳外链递归 + 带图核验默认工作流**
   - 从第一层（或宿主 `search_web`）挑出 **2~6 条最核心 URL**，优先调用 `goodnews_read_source(urls=[...])` 批量并发深读（单条传 `url` 亦可，X 推文也可调 `goodnews_read_x_tweet`），一次性取回展开外链后的完整正文、全平台原图直链 `images`（覆盖 X / GitHub Issue & PR / Telegram 公开频道 / Reddit 多图画廊 / V2EX）、最高 30 楼结构化评论（含按含金量排序的 X 作者追评与评论附图）及精确发布时间。
   - **1 跳外链递归核验**：遇到需要核实文中网盘、官方文档、GitHub 链接或公告页时，传入 `followLinks: true`（可选 `maxFollowLinks` 1~4），自动并发完成严格 1 跳核验（`linkedSources`）并同步沉淀进 FTS5 记忆库。
   - **带图核验与图文对照默认流程（免 Shell 脚本、零重复视觉模型成本）**：
     1. 核查含截图的 X 推文、GitHub 报错 Issue/PR、Telegram 频道帖、Reddit 画廊或 V2EX 实测帖时，直接传 `downloadImages: true`（推荐同时传 `imageDir: "<当前会话 Artifact 目录>/goodnews-media"`，不传则默认落盘到后端 `DATA_DIR/media-cache`）；
     2. 工具一次调用即经后端代理安全下载、魔数校验并去重落盘，直接返回 `localImages[]`（含 `localPath`、`source: post/comment/linked`、`author`）；
     3. 宿主直接用 `read_file` 读取关键 `localImages[].localPath` 核实截图真实内容（核对金额、报错码、时间戳、截断细节等）；
     4. 若截图对用户判断至关重要（如教程打假、报错定位、UI/账单核实），将 `localImages[].localPath` 以本地绝对路径直接嵌入 Markdown Artifact 对应章节（多图可使用 `carousel` 轮播展示），确保用户在客户端内直接原位看图，不受外部图床防盗链/代理限制。
   - 对需要多方验证的具体网页/工具条目，调用 `goodnews_inspect_topic` 拉取结构化核查结果与社区笔记。

## 2. 展示与三要素溯源硬规范（禁模糊时间，必写平台+来源+具体日期）

- **每条资讯必带三要素**：无论是来自 GoodNews MCP 还是宿主自带 `search_web`，向用户呈现任何新闻、推文、优惠、平台政策或开源项目时，**每一条都必须明确标出**：
  1. **查找到的平台/通道**：例如 `GoodNews · X 关注博主库`、`GoodNews · GitHub Issue/PR`、`GoodNews · V2EX`、`GoodNews · Linux.do`、`GoodNews · NodeSeek`、`GoodNews · Telegram`、`GoodNews · Hacker News`、`GoodNews · Reddit`、`GoodNews · 国内新闻`、`宿主 search_web`；
  2. **具体消息来源**：具体博主 handle / 仓库或媒体名 / 网站域名及原文链接（如 `@zhuxufng154415`、`openai/codex#42`、`kiro.dev`、`r/LocalLLaMA`）；
  3. **精确到日的具体时间**：例如 `2026-12-06 09:11` 或 `2026-11-12`（可直接复用 MCP 返回的 `sourceCitation` / `publishedTime` / `publishedDate`）。
- **严禁模糊时间**：绝不允许用 `[2026-12 有效]`、`近期`、`最近`、`几天前` 等模糊字样代替具体日期；若某网页（如产品官网定价页或摘要）确实未标明发布日期，必须如实写 **`发布日期未标明（核验于 YYYY-MM-DD）`**，绝不编造日期。
- **优先按时效倒序**：汇总多条资讯时按精确发布日期倒序排列，区分「今日/近期有确切日期的一手动态」与「官网长期政策/未标日期页面」。

## 3. 按场景切换分析视角

- **优惠 / 学生认证 / 地区限制**：逐条核对地区差异、卡/身份门槛、失效日期与封号风控；明确标注哪些来自官方公告、哪些来自社区实操；对涉及先付费退款或不明脚本的教程必须核查评论区翻车实证与截图细节。
- **报错排障 / 事实核查**：优先深读 GitHub Issue/PR 高楼层评论与极客社区实测帖（含报错截图），追溯一手解法与反转点，避免仅凭摘要二次转述。
- **社区口碑 / 开源工具调研**：结合 X、Reddit、HN、GitHub Issue/PR、V2EX/Linux.do 一线体验与吐槽点给出真实优劣对比。

## 4. 自我迭代闭环（每次真实调研必做）

当你完成一次面向用户的情报调研与分析后，主动做两件事：
1. **记录体验遥测（`goodnews_log_feedback`）**：
   - 客观评估本轮 GoodNews 工具召回质量（`qualityScore` 1~5 分）：X/Reddit/GitHub/社区是否有盲区、是否漏抓近期大V、是否混入噪声？
   - 把具体可落地的短板写入 `gaps` 和 `suggestions`，并填写 `hostAgent`（如 `antigravity` 或 `deepseek-harness`）。
2. **随手补充高价值信源 / 书签**：
   - 在调研中若新发现高信噪 X 博主且符合用户长期关注方向，或产出重要结论出处，可通过 `goodnews_manage_sources`（建议先向用户简要说明或按需沉淀）扩充重点博主库或收藏书签。
3. **定期系统自检（`goodnews_diagnostics` + `goodnews_list_feedback`）**：
   - 当用户要求优化 GoodNews 本身、或你发现近期多条搜索召回偏少时，调 `goodnews_diagnostics` 与 `goodnews_list_feedback(status="open")`，汇总高优先级缺陷并给出直接的配置调优或代码改进提案；优化完成后将对应条目更新为 `applied`。
