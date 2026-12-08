<div align="center">

# GoodNews

**本地优先的多源情报检索、多跳事实核查与社媒 / 电商评论分析工作台**

Web 可视化工作台 + 18 工具 Stdio MCP Server · 零外置数据库与 Docker 依赖

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933.svg)](https://nodejs.org/)
[![Vue 3](https://img.shields.io/badge/Vue-3%20%2B%20Vite-42b883.svg)](https://vuejs.org/)
[![Fastify](https://img.shields.io/badge/Fastify-5-000000.svg)](https://fastify.dev/)
[![SQLite FTS5](https://img.shields.io/badge/SQLite-WAL%20%2B%20FTS5-003B57.svg)](https://www.sqlite.org/fts5.html)
[![MCP Server](https://img.shields.io/badge/MCP-18%20Tools%20%2B%207%20Prompts-6E56CF.svg)](apps/mcp)
[![Tests](https://img.shields.io/badge/Vitest-68%20files%20%2F%20520%20tests-22c55e.svg)](#开发与校验)

[English](README.md) | **简体中文**

</div>

> **旧版归档说明**：早期 Python + LangGraph + Neo4j + PostgreSQL MVP（`0.0.x`）已完整保留在 [`legacy-python`](https://github.com/wufeng1234567/goodnews/tree/legacy-python) 分支；当前 `main` 分支为全面重构后的单机 TypeScript 工作台与 MCP 服务。

---

## 项目概览

**GoodNews** 是一套面向开发者、研究者与内容团队的**本地优先（Local-First）情报与评论洞察工作台**。无需 PostgreSQL、Redis、Neo4j 或 Docker，只需 Node.js 即可运行完整的 Web 界面与 Agent 工具链，将所有账号凭据、深读记忆与分析数据留在本地 SQLite。

系统通过 **Fastify + SQLite 同一套业务内核提供双入口**：
1. **Web 工作台（`Vue 3 + Pinia + Vite`）**：覆盖智能对话、全网多源并行搜、国内外热榜巡检、五大平台定向评论采集（含晒图预览与数量控制）、X 免登录博主跟踪、楼层交锋洞察、多格式导出以及六大平台统一账号池。
2. **18 工具 Stdio MCP Server（`@goodnews/mcp`）**：无缝接入 **OpenAI Codex CLI**、**Antigravity**、**Claude Code**、**Cursor** 等宿主 Agent，关闭重复 LLM 调用成本，直接向宿主返回高信噪原文、精确发布日期、1 跳外链核验结果、安全缓存截图与本地 FTS5 记忆召回。

---

## 核心功能清单

### 1. 多源并行检索与精选热榜
- **跨通道实时搜索**：一次聚合 X 关注博主库、GitHub 仓库与实时 Issue/PR、Hacker News、Reddit、V2EX、Linux.do、NodeSeek、B 站视频（附采集价值评分 `collectAdvisory`）、国内科技媒体与全网网页通道。
- **反 SEO 内容农场与意图预设（`focusPreset`）**：支持 `learn`（优先官方文档与活跃开源仓库、降权内容农场）、`deals`、`pitfalls`、`alternatives`、`tech_updates` 与 `auto`。
- **可追溯三要素与信誉提示**：每条结果均带检索通道、具体作者/站点、精确发布时间戳及 `reputation` / `qualityHints` 质量提示。
- **国内外热榜聚合与今日速览**：汇聚海外前沿开源/AI 社区与国内热榜，支持筛选、收藏与一键深读。

### 2. 免登录批量深读、多跳溯源与 FTS5 本地记忆
- **并发批量深读（`goodnews_read_source`）**：单次并发读取 1–6 条公开链接（X 推文、GitHub 仓库/Issue/PR、Reddit、HN、V2EX、Telegram 公开频道及普通网页），提取正文、最高 30 楼结构化评论、精确时间，并支持可选 `followLinks`（1 跳外链核验）与 `downloadImages`（安全落盘大图供多模态看图核验）。
- **多跳溯源与作者/域名信誉账本**：自动构建 `supports` / `contradicts` / `context` 证据边（`goodnews_trace`），支持跨平台审计作者历史发言（`goodnews_author_history`）与查询信誉账本（`goodnews_source_reputation`）。
- **SQLite FTS5 全文检索记忆**：深读过的文档与评论自动沉淀入本地 FTS5，支持毫秒级召回（`goodnews_memory_search`）。

### 3. 五大平台定向采集、评论晒图预览与数量控制
- **覆盖五大主流平台**：**B站**（WBI 匿名签名 + `buvid3` 访客态 + UP 主投稿列表）、**抖音**（免登录移动分享页 + 隔离浏览器楼中楼补齐）、**小红书**（默认零登录仅提正文图文，受限评论硬封顶 ≤60 条）、**淘宝/天猫**、**京东**（适配 2026 新版 `react-virtuoso` 评价弹窗被动抓包 + 原生浏览器人机协作）。
- **精确数量控制**：支持在采集配置气泡与重采流程中自由切换 `20 / 50 / 100 / 200 / 500` 条、自定义条数或全量抓取，采集器与 `CommentService` 均按目标条数精确停机或跨页翻页。
- **评论晒图采集、防盗链代理与灯箱放大**：
  - 全五平台（含京东追评晒图）统一提取 `images_json` 落库与冲突回填；
  - `IntelMediaCache` 自动为 `360buyimg.com`、`hdslb.com`、`xhscdn.com`、`alicdn.com`、`douyinpic.com`、`byteimg.com` 注入对应 `Referer` 头拉取缓存；
  - 原始评论页提供 **「有图」** 筛选胶囊、评论/回复/表格缩略图网格、**灯箱点击放大预览** 及 `评论图片`（`images`）字段导出（支持 `xlsx` / `md` / `txt` / `json`）。
- **京东默认好评歧义消解**：自动解码接口 `defaultGoodCountText` Base64 字段（如 `65个用户默认评价了该商品`）并在记录顶部透出提示，明确区分“默认好评计数”与“有文字正文评价数量”。
- **零风控文本 / Network JSON 导入**：支持直接粘贴网页买家评价或浏览器 DevTools Network 原始响应进行分析，全程零爬虫风控。

### 4. 评论洞察与楼层交锋分析引擎
- 自动折叠低价值水评，生成包含以下维度的结构化分析报告：
  - **情绪统计与水评过滤**（有效评论数、正负倾向、买家提问数、累计获赞量）；
  - **高赞声量倒挂预警（`hotVoice`）**：识别表面刷量评论与高赞真实反馈背离；
  - **楼层交锋卡片（`threadDebates`）**：自动识别追评反转、拔草辟谣、买前追问解答与高频痛点共鸣；
  - **主题聚类、FAQ 提取与一键复制/导出 Markdown 简报**。

### 5. 六大平台统一账号池与原生浏览器沙箱
- 在 `/settings/accounts/:platform` 统一路由标签页与顶部快捷弹窗中，用完全一致的交互管理 **京东、淘宝天猫、小红书、抖音、B站、X（Twitter）** 六大平台多账号（主号 / 采集小号分离）。
- 采用基于本地 `SecretBox` 的 **AES-GCM 加密存储** 与按账号隔离的 Chrome/Edge 持久化用户目录（Native CDP 通道），支持一键登录态校验、频控冷却保护与人工协同暂停，绝不自动绕过验证码。

### 6. 对话工作台与闭环遥测自迭代
- 自研轻量 Tool Loop 对话界面，可接兼容 OpenAI 格式或 DeepSeek 的大模型端点进行联网追问与材料分析。
- 通过 `goodnews_diagnostics`、`goodnews_log_feedback` 与 `goodnews_list_feedback` 沉淀检索召回评分、缺口与优化建议。

---

## 界面全景展示

### 智能对话与多源情报检索

| 智能对话工作台 (`/`) | 多源并行关键词搜索 (`/search?tab=search`) |
| :---: | :---: |
| ![智能对话工作台](docs/screenshots/01-chat-workbench.png) | ![多源搜索结果](docs/screenshots/02-search-multi-source.png) |
| *多轮对话工作台与结构化联网检索回答* | *自动切词并聚合 X、GitHub、HN、B站与全网结果的统一清单* |

| 全球与国内精选热榜 (`/search?tab=feed`) | X 免登录重点博主信息流 (`/collect?tab=bloggers`) |
| :---: | :---: |
| ![精选热榜](docs/screenshots/03-hot-feeds.png) | ![X 重点博主流](docs/screenshots/05-collect-x-bloggers.png) |
| *GitHub Trending、Reddit、HN 与国内热点分类筛选与一键深读* | *免登录跟踪重点开发者与官方账号动态，支持分组检索与快速鉴定* |

### 定向采集、评论晒图灯箱与楼层交锋洞察

| 五大平台定向采集与数量配置 (`/collect?tab=social`) | 评论晒图缩略图、「有图」筛选与京东默认好评提示 (`/collect/records/:id/raw`) |
| :---: | :---: |
| ![定向采集台](docs/screenshots/04-collect-social.png) | ![原始评论与晒图](docs/screenshots/06-collect-raw-images.png) |
| *支持按条数/全量控制预算，查看五大平台风控策略与历史记录* | *自动透出默认好评数说明，防盗链代理渲染晒图并支持多格式导出* |

| 评论晒图灯箱放大预览 (`/collect/records/:id/raw`) | 评论分析与楼层交锋洞察 (`/collect/records/:id/analysis`) |
| :---: | :---: |
| ![评论晒图灯箱](docs/screenshots/07-collect-image-lightbox.png) | ![评论分析报告](docs/screenshots/08-collect-analysis.png) |
| *支持点击缩略图全尺寸放大与多图切换查看* | *折叠水评、提炼高赞父评与楼中楼交锋观点并一键导出 Markdown* |

### 历史记录、六大平台统一账号池与模型配置

| 记录、鉴定与收藏档案 (`/history`) | 六大平台统一账号池 (`/settings/accounts/all`) |
| :---: | :---: |
| ![记录与收藏](docs/screenshots/09-history-records.png) | ![统一账号池](docs/screenshots/10-settings-accounts-pool.png) |
| *集中管理收藏夹、开源/活动鉴定记录、搜索汇总与评价档案* | *京东/淘宝/小红书/抖音/B站/X 统一标签页与隔离状态管理* |

| 大模型连接与 X 搜索索引配置 (`/settings/models`) |
| :---: |
| ![模型与索引配置](docs/screenshots/11-settings-models.png) |
| *本地加密保存 API 凭据、自动识别模型视觉/联网属性及 X 索引回退策略* |

---

## 系统架构与目录结构

```mermaid
flowchart LR
    Agent["宿主 AI Agent（Codex / Antigravity / Claude Code）"] -- "Stdio (JSON-RPC)" --> MCP["apps/mcp (@goodnews/mcp)\n18 个工具 + 7 套分析方法论 Prompt"]
    User["用户浏览器"] -- "HTTP (127.0.0.1)" --> Web["apps/web (Vue 3 + Vite + Pinia)"]
    MCP -- "HTTP / SSE (127.0.0.1)" --> Server["apps/server (Fastify 5)"]
    Web -- "/api/v1/*" --> Server
    Server --> Contracts["packages/contracts (Zod 契约)"]
    Server --> DB["SQLite (WAL + FTS5)\n& 本地媒体缓存"]
    Server --> Collectors["五大平台与全网采集器\n（Playwright Core 原生 CDP 沙箱 + 安全代理抓取）"]
```

| 目录 | 说明 |
| :--- | :--- |
| [`apps/server`](apps/server) | Fastify 5 后端服务：SQLite 迁移（`v1`–`v26`）与 FTS5 仓库、多源/社媒/电商采集器、评论洞察引擎、防盗链与 SSRF 校验图片代理、多格式导出器（`.xlsx`/`.md`/`.txt`/`.json`）、AES-GCM 账号池与轻量 Agent 运行时。 |
| [`apps/web`](apps/web) | Vue 3 + TypeScript + Vite + Pinia 前端工作台：智能对话、全网搜与热榜、五大平台定向采集、原始评论图集与灯箱、评论洞察看板、记录收藏与六平台账号池设置页。 |
| [`apps/mcp`](apps/mcp) | 基于 `@modelcontextprotocol/sdk` 的 Stdio MCP 服务端，提供 **18 个工具**与 **7 个分析 Prompt**，支持 `GOODNEWS_API_URL` 及回环地址静默自动拉起（`GOODNEWS_AUTO_START`）。 |
| [`packages/contracts`](packages/contracts) | 前后端及 MCP 共享的 Zod 校验契约与 TypeScript 类型定义。 |
| [`docs/`](docs) | 架构文档、使用说明及界面截图（`docs/screenshots/`）。 |

---

## 平台采集策略与安全边界矩阵

| 平台 | 默认安全档 | 扩展采集能力 | 评论晒图与灯箱 | 防风控与熔断机制 |
| :--- | :--- | :--- | :---: | :--- |
| **B 站** | 免登录 WBI 匿名签名 + `buvid3`（正文、父热评、楼中楼、UP 主投稿） | 绑定账号可解锁更多父评翻页 | 支持（`hdslb.com` Referer） | 抖动节流，遇 `-412` / `-352` 立即停机保数据 |
| **抖音** | 移动分享页免登录详情 + 匿名一级热评 | 原生沙箱浏览器辅助补齐楼中楼 | 支持（`douyinpic.com` / `byteimg.com`） | 8 秒防卡死哨兵，遇 403/429 自动冷却 15 分钟 |
| **小红书** | 零登录仅提取笔记正文、标签、互动数据与 SSR 首屏 | 仅限小号开启受限评论（硬封顶 ≤60 条） | 支持（`xhscdn.com` Referer） | 无号拒绝自动化抓评；命中 `300013` / 验证码冷却 6 小时 |
| **淘宝 / 天猫** | 安全探测公开商品信息，不发全量评价接口 | 原生浏览器人机协同被动抓包 | 支持（`alicdn.com` Referer） | 建议独立小号低频使用；命中 `RGV587` / 滑块冷却 6 小时 |
| **京东** | 公开商品探测 + `club` 轻量接口 | 适配 2026 `react-virtuoso` 评价弹窗多页滚动 + 折叠评价 + 默认好评解码 | 支持（`360buyimg.com` `.jpg.dpg` 代理） | 并发目录锁 + 人工协同暂停；命中频控页立即冷却 2 小时 |
| **X (Twitter)** | 重点博主库免登录刷新 + 公开索引补充 | 可选多账号主从轮询调度（`main` / `worker`） | 支持（推文附图本地缓存） | 连续 429 与冷却时间窗追踪，密钥脱敏不泄密 |

> **五大社媒与电商平台均额外支持在前端「评价文本导入」或 MCP `goodnews_comment_insights(rawText=...)` 中直接粘贴网页评论正文或 DevTools Network JSON/JSONP 响应，实现零风控分析。**

---

## MCP 服务端（`@goodnews/mcp`）接入与工具清单

`apps/mcp` 原生兼容 **OpenAI Codex CLI**、**Antigravity**、**Claude Code**、**Cursor** 等标准 MCP 宿主。

### MCP 配置示例（`mcp_config.json` / `config.toml`）

```json
{
  "mcpServers": {
    "goodnews": {
      "command": "node",
      "args": ["/path/to/goodnews/apps/mcp/dist/index.js"],
      "env": {
        "GOODNEWS_API_URL": "http://127.0.0.1:18600"
      }
    }
  }
}
```

> 当配置为本机默认回环端口（`18600` / `18610`）且 `GOODNEWS_AUTO_START` 未设为 `"false"` 时，MCP 会在后端未启动时自动静默拉起已构建的本地服务端。

<details>
<summary><strong>展开查看全部 18 个 MCP 工具与 7 套 Prompt</strong></summary>

- **检索与动态**：`goodnews_search`、`goodnews_hot_feeds`、`goodnews_x_posts`、`goodnews_x_refresh`
- **深读、溯源与记忆**：`goodnews_read_source`、`goodnews_read_x_tweet`、`goodnews_inspect_topic`、`goodnews_trace`、`goodnews_trace_history`、`goodnews_author_history`、`goodnews_source_reputation`、`goodnews_memory_search`
- **评论采集与洞察**：`goodnews_collect_comments`、`goodnews_comment_insights`
- **信源管理与自迭代**：`goodnews_manage_sources`、`goodnews_diagnostics`、`goodnews_log_feedback`、`goodnews_list_feedback`
- **方法论 Prompt**：`analyze_deals_and_risks`、`fact_check_claim`、`product_reputation_audit`、`daily_intel_briefing`、`self_iterate_goodnews`、`build_learning_path`、`social_campaign_insights`

</details>

---

## 快速启动

### 环境要求
- **Node.js** `>= 22.19.0`
- **pnpm**（仓库声明 `pnpm@12.4.1`）
- *（可选）* 本机 Chrome 或 Microsoft Edge（用于京东 / 淘宝 / 小红书 / 抖音交互式登录与受限采评）

### 安装与构建

```bash
git clone https://github.com/wufeng1234567/goodnews.git
cd goodnews
pnpm install
pnpm build
```

### 运行模式

- **生产一键启动（单进程托管前端 + API，监听 `http://127.0.0.1:18600`）**：
  ```bash
  # Windows 可直接双击根目录 start-goodnews.bat
  NODE_ENV=production PORT=18600 node apps/server/dist/main.js
  ```
- **开发热重载模式（API watch `18610` + 前端 Vite HMR `18620`）**：
  ```bash
  # Windows 可双击 start-dev.bat，或分别启动：
  pnpm --filter @goodnews/server dev
  pnpm --filter @goodnews/web dev
  ```

---

## 开发与校验

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm test
```

当前仓库实测结果：
- `pnpm typecheck`：全部工作区包（`contracts`、`server`、`web`、`mcp`）零错误通过；
- `pnpm lint`：0 errors（仅历史文件 `MarkdownBody.vue` 保留 1 条既有 `vue/no-v-html` warning）；
- `pnpm build`：全量编译构建成功；
- `pnpm test`：Vitest **68 个测试文件 / 520 个测试用例全部通过**。

---

## 安全与隐私设计

- **仅绑定本机回环地址**：默认监听 `127.0.0.1`，并对写接口执行同源/来源安全校验。
- **凭据加密与日志脱敏**：Cookie、Token 与模型 API Key 均通过本地 `SecretBox` AES-GCM 加密落库，API 返回仅做展示需要的字段控制且 HTTP 日志强制脱敏敏感请求头。
- **媒体代理 SSRF 与魔数防线**：拦截回环、链路本地及内网 IPv4/IPv6 地址，限制跳转次数，仅放行并通过魔数校验的 `PNG / JPEG / WebP / GIF / AVIF` 位图缓存落盘。
- **严守平台风控边界**：从不绕过或自动破解验证码，遇验证/登录要求立即暂停并交给用户在可见窗口中决定。

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
