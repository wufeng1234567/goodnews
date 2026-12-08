<div align="center">

# GoodNews

**Local-First Multi-Source Intelligence, Claim Verification, and Social / E-Commerce Comment Analysis Workbench**

Web Workbench + 18-Tool Stdio MCP Server · Zero External Database or Docker Required

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933.svg)](https://nodejs.org/)
[![Vue 3](https://img.shields.io/badge/Vue-3%20%2B%20Vite-42b883.svg)](https://vuejs.org/)
[![Fastify](https://img.shields.io/badge/Fastify-5-000000.svg)](https://fastify.dev/)
[![SQLite FTS5](https://img.shields.io/badge/SQLite-WAL%20%2B%20FTS5-003B57.svg)](https://www.sqlite.org/fts5.html)
[![MCP Server](https://img.shields.io/badge/MCP-18%20Tools%20%2B%207%20Prompts-6E56CF.svg)](apps/mcp)
[![Tests](https://img.shields.io/badge/Vitest-68%20files%20%2F%20520%20tests-22c55e.svg)](#development--verification)

**English** | [简体中文](README.zh-CN.md)

</div>

> **Legacy Archive Notice**: The earlier Python + LangGraph + Neo4j + PostgreSQL MVP (`0.0.x`) has been preserved on the [`legacy-python`](https://github.com/wufeng1234567/goodnews/tree/legacy-python) branch. The active `main` branch hosts the rewritten, self-contained Node.js / TypeScript monorepo (`goodnews_ts`).

---

## Overview

**GoodNews** is a local-first workbench for engineers, researchers, and creators who want verifiable primary-source intelligence and structured review analysis without handing credentials or raw history to third-party cloud SaaS platforms.

It provides **two synchronized interfaces backed by one Fastify + SQLite service**:
1. **A Web Workbench (`Vue 3 + Pinia + Vite`)** for AI-assisted multi-source research, curated global/domestic feeds, targeted social & e-commerce comment collection, comment image inspection, debate analysis, export, and unified multi-platform account management.
2. **A 18-Tool Stdio MCP Server (`@goodnews/mcp`)** built for host coding agents (such as **OpenAI Codex CLI**, **Antigravity**, **Claude Code**, and **Cursor**), returning compact primary-source evidence, exact timestamps, SSRF-checked cached screenshots, trace graphs, and FTS5 recall memory so the host LLM can synthesize at zero duplicate token cost.

---

## Core Capabilities

### 1. Multi-Source Intelligence Search & Curated Hot Feeds
- **Parallel cross-channel search**: Queries curated X (Twitter) blogger streams, GitHub repositories + live Issues/PRs, Hacker News, Reddit mirrors, V2EX, Linux.do, NodeSeek, Bilibili videos (with `collectAdvisory` value scoring), domestic tech media, and web fallback channels.
- **Anti-SEO & intent presets (`focusPreset`)**: Supports `learn` (prioritizes official documentation and active OSS repos while demoting SEO content farms), `deals`, `pitfalls`, `alternatives`, `tech_updates`, and `auto`.
- **Attribution & quality hints**: Every result includes retrieval channel, concrete source/author, exact timestamp (`publishedDate` / `publishedTime` / `sourceCitation`), `reputation` tier signals, and `qualityHints`.
- **Global & domestic hot feeds**: Aggregates curated overseas AI/developer trends and domestic hot topics with daily inspection briefs.

### 2. No-Login Deep Reader, Multi-Hop Claim Tracing & FTS5 Memory
- **Batch deep reader (`goodnews_read_source`)**: Concurrently reads 1–6 public URLs (X tweets, GitHub repos/Issues/PRs, Reddit threads & galleries, Hacker News, V2EX, Telegram public channels, and general articles), extracting body text, up to 30 structured comments, exact timestamps, optional 1-hop outbound link verification (`followLinks`), and local disk image caching (`downloadImages`).
- **Multi-hop tracing & reputation ledger**: Traces parent/quoted/reply chains into `supports` / `contradicts` / `context` evidence edges (`goodnews_trace`), audits author posting history across platforms (`goodnews_author_history`), and maintains domain/author trust scores (`goodnews_source_reputation`).
- **Persistent FTS5 recall**: Automatically indexes deep-read pages and comments in local SQLite FTS5 (`goodnews_memory_search`).

### 3. Targeted 5-Platform Social & E-Commerce Collector
- **Supported platforms**: **Bilibili** (guest WBI + `buvid3` pagination + creator space feeds), **Douyin** (guest share page + isolated browser fallback), **Xiaohongshu** (safe no-login note extractor by default; guarded comment cap `<= 60`), **Taobao / Tmall**, and **JD** (2026 virtualized `react-virtuoso` review modal packet capture + human-in-the-loop native browser sandbox).
- **Fine-grained count control**: Persist and adjust exact comment budgets (`20` / `50` / `100` / `200` / `500` / custom count or full capture) across UI popovers, re-collect flows, and backend job limits.
- **Comment image capture, proxy & lightbox**: Extracts comment and follow-up review photos across all 5 platforms into `comments.images_json`, injects platform-appropriate `Referer` headers in the SSRF-safe media proxy (`360buyimg.com`, `hdslb.com`, `xhscdn.com`, `alicdn.com`, `douyinpic.com`, `byteimg.com`), adds a local **"Has Images" (`有图`)** filter, thumbnail grids, **Image Lightbox** zoom preview, and `images` field export.
- **JD default-good review clarification**: Decodes JD's Base64 `defaultGoodCountText` summary (e.g., *"65 users gave default good ratings"*) into human-readable record warnings so users clearly understand why written comment counts differ from total rating counters.
- **Zero-risk paste / DevTools import & export**: Paste copied reviews or raw browser DevTools Network JSON/JSONP responses directly without any browser automation, and export structured results as `.xlsx`, `.md`, `.txt`, or `.json`.

### 4. Comment Insights & Floor Debate Engine
- Automatically filters low-signal spam comments and extracts:
  - **Sentiment & question breakdown** (`effectiveCount`, collapsed noise count, praise vs. critical ratio, cumulative likes);
  - **`hotVoice` inversion alerts** (highlights divergence between top-voted discussions and raw comment volume);
  - **`threadDebates` cards** (categorizing follow-up reversals, debunking replies, answered buyer Q&As, and shared pain points);
  - **Topic clusters, FAQ extraction, and copyable/exportable Markdown briefs**.

### 5. Unified 6-Platform Account Pool & Native Browser Sandbox
- Manages accounts for **JD**, **Taobao/Tmall**, **Xiaohongshu**, **Douyin**, **Bilibili**, and **X** inside one unified tabbed UI (`/settings/accounts/:platform`) and top-bar quick switcher.
- Uses **AES-GCM encrypted credentials (`SecretBox`)** stored in local SQLite paired with isolated per-account Chromium/Edge user-data directories launched natively via CDP for interactive login and human-verified risk gates.
- Never attempts to automatically solve or bypass CAPTCHAs or anti-bot walls — surfaces clear status hints, stops immediately on block signals, and enters platform cooldown timers.

### 6. Self-Contained AI Chat Workbench & Self-Iteration Telemetry
- Includes an interactive chat workbench driven by a lightweight TypeScript tool loop supporting configurable OpenAI-compatible or DeepSeek endpoints.
- Tracks MCP & search telemetry (`goodnews_diagnostics`, `goodnews_log_feedback`, `goodnews_list_feedback`) to diagnose stale blogger feeds, empty channels, or noisy recall.

---

## Screenshots

### AI Chat Workbench & Multi-Source Intelligence Search

| AI Chat Workbench (`/`) | Multi-Source Parallel Search (`/search?tab=search`) |
| :---: | :---: |
| ![AI Chat Workbench](docs/screenshots/01-chat-workbench.png) | ![Multi-Source Search](docs/screenshots/02-search-multi-source.png) |
| *Conversational workspace with multi-turn tech briefings and source attribution* | *Tokenized cross-channel search across X, GitHub, HN, Bilibili, and web guides* |

| Curated Global & Domestic Hot Feeds (`/search?tab=feed`) | X Key Bloggers No-Login Feed (`/collect?tab=bloggers`) |
| :---: | :---: |
| ![Hot Feeds](docs/screenshots/03-hot-feeds.png) | ![X Bloggers Feed](docs/screenshots/05-collect-x-bloggers.png) |
| *Daily ranked streams from GitHub Trending, Reddit, HN, and domestic feeds* | *Curated developer and official X feeds with group filters and instant triage* |

### Targeted Comment Collection, Image Preview & Debate Insights

| Targeted 5-Platform Collector & Budget Control (`/collect?tab=social`) | Captured Reviews with Image Thumbnails & JD Notice (`/collect/records/:id/raw`) |
| :---: | :---: |
| ![Social Collector](docs/screenshots/04-collect-social.png) | ![Raw Comments & Images](docs/screenshots/06-collect-raw-images.png) |
| *Precision comment count & depth controls alongside persistent capture history* | *Decoded default-rating hint, "Has Images" filter, proxied thumbnails, and export* |

| Interactive Comment Image Lightbox (`/collect/records/:id/raw`) | Comment Insights & Thread Debates (`/collect/records/:id/analysis`) |
| :---: | :---: |
| ![Image Lightbox](docs/screenshots/07-collect-image-lightbox.png) | ![Comment Analysis](docs/screenshots/08-collect-analysis.png) |
| *Full-resolution lightbox zoom with multi-image thumbnail strip* | *Top-voted thread debates, noise collapsing, buyer questions, and Markdown export* |

### Records Archive, Unified 6-Platform Account Pool & Model Settings

| Records, Inspections & Bookmarks (`/history`) | Unified 6-Platform Account Pool (`/settings/accounts/all`) |
| :---: | :---: |
| ![History Records](docs/screenshots/09-history-records.png) | ![Account Pool](docs/screenshots/10-settings-accounts-pool.png) |
| *Verifiable inspection records, search archives, bookmarks, and evaluations* | *Unified tabbed pool across JD, Taobao, Xiaohongshu, Douyin, Bilibili, and X* |

| LLM Connection & Search Index Settings (`/settings/models`) |
| :---: |
| ![Model Settings](docs/screenshots/11-settings-models.png) |
| *Encrypted API credential config, capability detection, and zero-login X search options* |

---

## Architecture & Monorepo Structure

```mermaid
flowchart LR
    Agent["Host AI Agent (Codex / Antigravity / Claude Code)"] -- "Stdio (JSON-RPC)" --> MCP["apps/mcp (@goodnews/mcp)\n18 Tools + 7 Prompts"]
    User["User Browser"] -- "HTTP (127.0.0.1)" --> Web["apps/web (Vue 3 + Vite + Pinia)"]
    MCP -- "HTTP / SSE (127.0.0.1)" --> Server["apps/server (Fastify 5)"]
    Web -- "/api/v1/*" --> Server
    Server --> Contracts["packages/contracts (Zod Schemas)"]
    Server --> DB["SQLite (WAL + FTS5)\n& Local Media Cache"]
    Server --> Collectors["Collectors & Native Browser Sandbox\n(Playwright Core CDP + Safe Fetch)"]
```

| Path | Description |
| :--- | :--- |
| [`apps/server`](apps/server) | Fastify 5 API server, SQLite migrations (`v1`–`v26`) & FTS5 repositories, collectors, comment insights engine, SSRF-safe media cache proxy, exporter (`.xlsx`/`.md`/`.txt`/`.json`), encrypted credential vault, and built-in Agent runtime. |
| [`apps/web`](apps/web) | Vue 3 + TypeScript + Vite + Pinia + Vue Router UI: AI chat workbench, multi-source search, hot feeds, 5-platform targeted collector, comment viewer with image grid/lightbox, insights dashboard, history archive, and 6-platform account pool settings. |
| [`apps/mcp`](apps/mcp) | MCP server exposing 18 tools and 7 analytical methodology prompts over `StdioServerTransport`, with automatic loopback discovery and optional silent local daemon auto-start (`GOODNEWS_API_URL`, `GOODNEWS_AUTO_START`). |
| [`packages/contracts`](packages/contracts) | Shared Zod schemas and TypeScript contracts used across server, web, and MCP packages. |
| [`docs/`](docs) | Architecture documentation, collector guides, and README screenshots (`docs/screenshots/`). |

---

## Platform Capability & Safety Matrix

| Platform | Default Safe Mode | Extended Capture Mode | Comment Images & Lightbox | Anti-Risk & Cooldown Guardrail |
| :--- | :--- | :--- | :---: | :--- |
| **Bilibili** | Guest WBI API + `buvid3` (content, parent & sub-replies, creator feeds) | Logged-in account unlocks deeper parent pagination | Yes (`hdslb.com` Referer proxy) | Jittered throttling; stops immediately on `-412` / `-352` |
| **Douyin** | Guest mobile share page + anonymous parent comments | Native browser sandbox assists sub-replies | Yes (`douyinpic.com` / `byteimg.com`) | Stalled sentinel + jittered delay; 15 min cooldown on 403/429 |
| **Xiaohongshu** | Zero-login metadata, text, tags & SSR preview only | Guarded account capture (hard-capped `<= 60`) | Yes (`xhscdn.com` Referer proxy) | Blocks automation without account; 6 h cooldown on `300013` / CAPTCHA |
| **Taobao / Tmall** | Safe metadata probe without sending full rate API | Interactive native browser passive packet capture | Yes (`alicdn.com` Referer proxy) | Dedicated alt account recommended; 6 h cooldown on `RGV587` / slider |
| **JD** | Public product probe + club fallback | Interactive native browser capture for 2026 `react-virtuoso` modal + folded reviews + default rating notice | Yes (`360buyimg.com` `.jpg.dpg` proxy) | Per-profile lock + human gate pause; 2 h cooldown on frequency/risk page |
| **X (Twitter)** | Curated key bloggers + public index / syndication fallback | Optional multi-account scheduler (`main` / `worker` roles) | Yes (tweet media cache) | Cooldown & consecutive-429 tracker; zero token/handle leaks |

> **All 5 e-commerce & social comment collectors also support zero-risk "Paste Review Text / DevTools Network JSON" import directly in the Web UI and `goodnews_comment_insights(rawText=...)` via MCP.**

---

## MCP Server (`@goodnews/mcp`) — 18 Tools & 7 Prompts

Built cleanly on `@modelcontextprotocol/sdk`, `apps/mcp` works out of the box with **OpenAI Codex CLI**, **Antigravity**, **Claude Code**, **Cursor**, or any MCP-compatible host.

<details>
<summary><strong>Click to view all 18 MCP Tools &amp; 7 Methodology Prompts</strong></summary>

### Discovery, Feeds & X Monitoring
| Tool Name | Purpose |
| :--- | :--- |
| `goodnews_search` | Multi-channel search across X bloggers, GitHub repos/Issues/PRs, HN, Reddit, V2EX, Linux.do, NodeSeek, Bilibili & web with `focusPreset` (`learn`, `deals`, `pitfalls`, `alternatives`, `tech_updates`, `auto`). |
| `goodnews_hot_feeds` | Retrieve curated global or domestic trending briefings. |
| `goodnews_x_posts` | Instant lookup of cached X blogger posts filtered by group, handle, keyword, or time range. |
| `goodnews_x_refresh` | Incrementally refresh tracked X bloggers in guest/no-login mode. |

### Deep Reading, Verification & Memory
| Tool Name | Purpose |
| :--- | :--- |
| `goodnews_read_source` | Batch deep read (1–6 URLs) with 1-hop outbound link verification (`followLinks`), structured comments, exact timestamps, and SSRF-safe image download (`downloadImages` + `imageDir`). |
| `goodnews_read_x_tweet` | Focused single-tweet reader with thread context, media, and replies. |
| `goodnews_inspect_topic` | Fetch a product, deal, or OSS project page and summarize community pros, pitfalls, and real metrics. |
| `goodnews_trace` | Multi-hop claim verification tree categorizing supporting, contradicting, and contextual evidence. |
| `goodnews_trace_history` | Query prior trace edges, debunk records, and verdict history from SQLite. |
| `goodnews_author_history` | Audit an author's recent posts and credibility signals across X, GitHub, V2EX, and Reddit. |
| `goodnews_source_reputation` | Query local domain and author reputation ledger (`trusted` / `neutral` / `caution`). |
| `goodnews_memory_search` | Sub-second SQLite FTS5 full-text search across previously deep-read pages and GitHub threads. |

### Targeted Comment Collection & Insights
| Tool Name | Purpose |
| :--- | :--- |
| `goodnews_collect_comments` | Budget-controlled collection from Bilibili (videos & creator spaces), Douyin, Xiaohongshu, Taobao, and JD, returning `localContentId`, `fetchStats`, and top root/sub comments. |
| `goodnews_comment_insights` | Analyze comments by `contentId`, `url`, or pasted `rawText`/Network JSON (collapsing spam, surfacing `hotVoice`, `threadDebates`, dimensions, FAQs, and `markdownBrief`). |

### Sources & Closed-Loop Telemetry
| Tool Name | Purpose |
| :--- | :--- |
| `goodnews_manage_sources` | Manage curated X bloggers and local bookmarks. |
| `goodnews_diagnostics` | Inspect blogger freshness, channel health, recall counts, and open feedback items. |
| `goodnews_log_feedback` | Persist quality scores (`1–5`), recall gaps, and improvement suggestions after a research task. |
| `goodnews_list_feedback` | Review or mark telemetry feedback items as `open` or `applied`. |

### Built-in Prompts
`analyze_deals_and_risks`, `fact_check_claim`, `product_reputation_audit`, `daily_intel_briefing`, `self_iterate_goodnews`, `build_learning_path`, `social_campaign_insights`

</details>

---

## Quick Start

### Prerequisites
- **Node.js** `>= 22.19.0`
- **pnpm** (`10+` / corepack; repository declares `pnpm@12.4.1`)
- *(Optional)* Local **Chrome** or **Microsoft Edge** for interactive browser login and guarded JD/Taobao/XHS/Douyin capture

### 1. Install & Build

```bash
git clone https://github.com/wufeng1234567/goodnews.git
cd goodnews
pnpm install
pnpm build
```

### 2. Configure Environment (Optional)

Copy `.env.example` to `.env` if you want to customize runtime ports or default model settings (`.env` is gitignored):

```env
NODE_ENV=development
PORT=18600
DATA_DIR=data
```

Model endpoints and encrypted platform cookies can also be configured directly inside the **Settings** UI (`/settings/models` and `/settings/accounts/all`), stored locally in SQLite (`apps/server/data/` or `apps/server/data-dev/`).

### 3. Run the Web Workbench

- **Production / Single-Process Mode (`http://127.0.0.1:18600`)**:
  ```bash
  # On Windows, you can simply double-click start-goodnews.bat
  NODE_ENV=production PORT=18600 node apps/server/dist/main.js
  ```
- **Development Mode (API watch `18610` + Vite HMR `18620`)**:
  ```bash
  # On Windows, double-click start-dev.bat, or run in two terminals:
  pnpm --filter @goodnews/server dev
  pnpm --filter @goodnews/web dev
  ```

### 4. Connect `@goodnews/mcp` to Codex / MCP Hosts

Add GoodNews to your host's MCP configuration (e.g., `~/.codex/config.toml` or `mcp_config.json`):

```json
{
  "mcpServers": {
    "goodnews": {
      "command": "node",
      "args": ["/absolute/path/to/goodnews/apps/mcp/dist/index.js"],
      "env": {
        "GOODNEWS_API_URL": "http://127.0.0.1:18600"
      }
    }
  }
}
```

> When pointing to default loopback ports (`18600` or `18610`), `@goodnews/mcp` automatically probes health and can silently start the compiled local backend if `GOODNEWS_AUTO_START` is not set to `"false"`.

---

## Development & Verification

Run the full verification suite from the repository root:

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm test
```

Latest verified suite on `main`:
- `pnpm typecheck`: **0 errors** across `@goodnews/contracts`, `@goodnews/server`, `@goodnews/web`, and `@goodnews/mcp`.
- `pnpm lint`: **0 errors** (`1` pre-existing `vue/no-v-html` warning in `MarkdownBody.vue`).
- `pnpm build`: Production bundles and TypeScript outputs built cleanly for all 4 workspace packages.
- `pnpm test`: **68 test files / 520 tests passed** via Vitest.

---

## Security & Privacy Model

- **Loopback-only binding**: Binds exclusively to `127.0.0.1` and enforces origin checks on mutating API routes.
- **Encrypted local credential store**: Cookies, tokens, and model API keys are encrypted at rest via per-data-dir AES-GCM (`SecretBox`), masked in API responses, and redacted from Fastify HTTP logs.
- **SSRF & MIME magic-byte defense**: Media proxy and external fetchers validate public URLs (blocking loopback, link-local, private IPv4/IPv6 ranges, and unsafe redirects) and inspect image magic headers (`PNG`, `JPEG`, `WebP`, `GIF`, `AVIF`) before caching to disk.
- **Human-in-the-loop compliance**: Interactive login and anti-bot gates pause cleanly for the user in a visible browser window without bypassing CAPTCHAs.

---

## License

This project is licensed under the [MIT License](LICENSE).
