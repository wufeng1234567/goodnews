# Phase 0 笔记：旧项目审计、映射与决策

时间：2026-11-16 15:34（16:10 修订，修复 Review P0/P1）
状态：Phase 0 修订稿，等待独立复核

## 1. 环境事实

| 项 | 实测 |
|----|------|
| 工作目录 | `D:\goodnews` |
| 旧项目 | `D:\goodnews\goodnews_python`（含独立 `.git`，只读参考） |
| 新项目 | `D:\goodnews\goodnews_ts` |
| Node | v22.20.0 |
| pnpm | 12.4.1 |
| git | 2.52.0.windows.1 |
| `goodnews_ts/.env` | **不存在**（Phase 5 推送前需补齐，Phase 0–4 不受影响） |

实际路径与需求描述一致，无需重新映射。

## 2. 统计口径（先定义，再报数）

为避免“行数”歧义，本文件所有规模数字统一按双值报告：**总行数（非空行数）**。

| 范围 | 定义 | 总行 | 非空行 |
|------|------|------|--------|
| 后端业务代码 | `backend/app/**/*.py` | **7,316** | **6,356** |
| 后端全量 Python | `backend/**/*.py`，排除 `.venv/`、`__pycache__/`、`.pytest_cache/`、`*.egg-info` | **8,355** | **7,239** |
| 前端组件 | `frontend/src/components/*.vue`，18 个文件 | **3,216** | — |
| 前端页面 | `SocialView.vue` | **908** | **810** |
| 前端页面 | `HomeView.vue` / `ExploreView.vue` | 413 / 276 | — |

统计命令：

```bash
find backend/app -name '*.py' -print0 | xargs -0 wc -l           # 总行
find backend/app -name '*.py' -print0 | xargs -0 grep -c '[^[:space:]]'  # 非空行
```

> 更正说明：初版误写“约 5018 行”，口径不明且数值错误，已废弃。

## 3. 旧项目真实结构

```text
goodnews_python/
  backend/app/                     7,316 行（含空行）
    main.py                        FastAPI 入口：lifespan、CORS、/api/v1
    bootstrap.py                   容器装配（128 行）
    api/deps.py                    依赖注入
    api/v1/                        health / factcheck / search / social / graph
    core/config.py                 pydantic-settings，30+ 配置项
    core/url_guard.py              SSRF 防护（scheme + 凭据 + DNS + 内网/回环阻断）
    db/tables.py                   3 表（见 4.5）
    db/repository.py               factcheck 快照
    db/social_repository.py        社媒快照
    db/social_job_repository.py    任务状态
    graph/                         state / prompts / nodes / guardrails / builder / ports
    knowledge_graph/               Neo4j repository + verifier + seed_data（41 实体 / 30 关系）
    llm/client.py                  OpenAI SDK 唯一出口（chat / chat_json / chat_stream）
    models/                        factcheck / social / search / article / llm / common / health
    platforms/                     base / bilibili / douyin / xiaohongshu / browser
    platforms/douyin_js/           606KB JS 签名资源（a_bogus / secsdk / bdms）
    services/                      9 个业务服务
    crawler/                       Scrapy spider + trafilatura + runner
  frontend/src/                    3 views / 18 components / 6 composables / 5 stores
  tests/                           8 个测试文件（README 标注 20 passed，本次未复跑）
```

## 4. 关键契约（重构对齐基准）

### 4.1 FastAPI 路由清单（19 条，前缀 `/api/v1`）

| # | 方法与路径 | 用途 |
|---|-----------|------|
| 1 | `GET /health` | 依赖健康、LLM 配置、图谱规模 |
| 2 | `POST /factcheck` | 同步跑五节点链路 |
| 3 | `GET /factcheck/history` | 最近核查记录 |
| 4 | `GET /factcheck/{id}` | 单次核查结果 |
| 5 | `POST /search` | 关键词新闻搜索 |
| 6 | `GET /search/hot` | 热点新闻 |
| 7 | `GET /social/platforms` | 平台能力 |
| 8 | `GET /social/auth/status` | 三平台登录态 |
| 9 | `POST /social/auth/login` | 打开浏览器登录 |
| 10 | `POST /social/auth/logout` | 退出并删除登录态 |
| 11 | `POST /social/auth/refresh` | 刷新 Cookie |
| 12 | `POST /social/fetch` | 内容详情 + 评论预览 |
| 13 | `POST /social/jobs` | 创建全量采集任务 |
| 14 | `GET /social/jobs/{id}` | 任务状态 |
| 15 | `GET /social/jobs/{id}/export` | 导出 xlsx/md/txt |
| 16 | `GET /social/comments/replies` | B 站楼中楼 |
| 17 | `GET /social/history` | 历史采集列表 |
| 18 | `GET /social/history/{id}` | 历史快照 |
| 19 | `GET /graph/stats` | 图谱规模 |

### 4.2 请求契约（关键字段）

`FactCheckRequest`
- `input_type`: `auto | url | text`，默认 auto
- `content`: 1–50,000 字符，strip 后不可为空
- `language`: 默认 `zh`，≤16
- `max_evidence_rounds`: 0–3，可空（默认取配置 2）
- `input_type=url` 时必须 http/https 且含 hostname

`SocialFetchRequest`
- `url`: 5–2,000；从分享文案中用正则抽取第一个 URL，去掉尾部中英文标点
- `max_comments`: 默认 30，0–100,000（0 = 全量，后台任务用）
- `include_replies`: 默认 true

`SocialJobCreateRequest`
- 同 url 规则；`max_comments` 默认 0（0 = 全量，受服务端上限约束）

`SocialComment`
- `id`、`content_id`、`text` 必填
- `parent_id` 可空；`like_count` / `reply_count` 默认 0
- `replies` 递归（楼中楼）

`SocialJobStatus`
- `state`: `queued | running | completed | failed | cancelled`
- `progress`: 0–100
- `max_comments` / `total_fetched` / `record_id` / `error` / 三个时间戳

### 4.3 响应契约（关键字段）

`FactCheckResponse` = `VerdictResult` + 元数据
- 裁决：`verdict`（4 值）、`confidence`（0–1）、`claims[]`、`evidence[]`、`graph_verification`、`reasoning`
- 元数据：`id`、`input_type`、`source_url`、`article`、`trace[]`、`warnings[]`、`duration_ms`、`created_at`

`SocialFetchResponse`
- `id`、`platform`、`content`、`comments[]`、`fetched_at`
- `total_comments_fetched`、`has_more`
- `collection_method`: `public_api | browser_api`
- `auth_mode`: `none | cookie | storage_state`
- `warnings[]`

### 4.4 导出字段

| 格式 | 结构 |
|------|------|
| xlsx | Sheet「内容信息」：字段/值两列（平台、标题、作者、原链接、发布时间、采集时间、评论数、简介、热度）；Sheet「评论」：序号、层级、父评论ID、评论ID、作者、评论内容、点赞、回复数、发布时间 |
| md | 标题 → 平台/作者/原链接/发布/采集时间/评论数 → 热度数据 → 内容简介 → 评论树（`>` 表示层级） |
| txt | 同构纯文本，缩进表示层级 |

三种格式均含**来源链接**与**采集时间**。

### 4.5 数据库表（PostgreSQL）

| 表 | 关键字段 | 用途 |
|----|----------|------|
| `factcheck_records` | `id`、`input_type`、`input_preview`、`source_url`、`article_title`、`verdict`、`confidence`、`result JSONB`、`created_at` | 核查完整快照 |
| `social_fetch_records` | `id`、`platform`、`content_id`、`url`、`title`、`author_name`、`comments_fetched`、`metrics JSONB`、`result JSONB`、`fetched_at` | 社媒采集快照 |
| `social_fetch_jobs` | `id`、`platform`、`url`、`state`、`max_comments`、`total_fetched`、`progress`、`record_id`、`error`、`created_at`、`updated_at`、`finished_at` | 后台任务状态 |

### 4.6 配置项清单（30+）

| 分组 | 变量 |
|------|------|
| 应用 | `APP_NAME` `APP_ENV` `DEBUG` `API_PREFIX` `CORS_ORIGINS` |
| PostgreSQL | `POSTGRES_*` `DATABASE_URL` `DATABASE_ENABLED` `DATABASE_ECHO` |
| Redis | `REDIS_URL` `REDIS_ENABLED` `CACHE_TTL_SECONDS` |
| Neo4j | `NEO4J_URI` `NEO4J_USER` `NEO4J_PASSWORD` `NEO4J_DATABASE` `NEO4J_ENABLED` |
| LLM | `DEEPSEEK_API_KEY` `LLM_BASE_URL` `LLM_MODEL` `LLM_TIMEOUT_SECONDS` `LLM_MAX_RETRIES` `LLM_TEMPERATURE` `LLM_MAX_TOKENS` `LLM_JSON_REPAIR_ATTEMPTS` |
| 核查 | `FACTCHECK_MAX_EVIDENCE_ROUNDS` `MAX_CLAIMS` `MAX_ARTICLE_CHARS` `MAX_FACTCHECK_INPUT_CHARS` `EVIDENCE_FETCH_TOP_N` |
| 搜索 | `SEARCH_PROVIDER` `SEARCH_RESULT_LIMIT` `SEARCH_TIMEOUT_SECONDS` |
| 爬虫 | `CRAWLER_TIMEOUT_SECONDS` `CRAWLER_PLAYWRIGHT_ENABLED` `PLAYWRIGHT_TIMEOUT_MS` `PLAYWRIGHT_BROWSER_CHANNEL` `ALLOW_PRIVATE_URLS` |
| 社媒 | `SOCIAL_BROWSER_*` `SOCIAL_STATE_DIR` `SOCIAL_MAX_COMMENTS_DEFAULT` `SOCIAL_LOGIN_TIMEOUT_SECONDS` `SOCIAL_KEEPALIVE_HOURS` `SOCIAL_FULL_MAX_COMMENTS` `XHS_COOKIE` `DOUYIN_COOKIE` `BILIBILI_COOKIE` |

## 5. 旧项目关键行为（重构必须保留的语义）

### 5.1 核查链路

`fetch_article → extract_claims → retrieve_evidence → graph_verify →(可回跳)→ adjudicate`

**回跳条件**（`graph/nodes.py:211-219`）：

- `required_evidence = 1 if claims<=1 else min(3, claims)`
- `coverage >= 0.75`（已覆盖主张 / 全部主张）
- 两者同时满足才算证据充分
- 图谱 `CONTRADICTED` 时强制视为充分，不再回跳
- 第二个终止条件：`next_queries` 为空则直接进入裁决（`graph/builder.py:23-24`）

### 5.2 旧护栏（6 条，含未记录的提前返回）

| # | 条件 | 处置 | 阈值 |
|---|------|------|------|
| R0 | 无 claims | 提前返回 insufficient | confidence ≤ 0.20 |
| R1 | 无证据且图谱 insufficient | 整体降级 | confidence ≤ 0.25 |
| R2 | 图谱存在矛盾且整体 true | 改 partial/false | confidence ≤ 0.75 |
| R3 | 整体 true 但有未覆盖主张 | 改 partial | confidence ≤ 0.60 |
| R4 | 图谱 insufficient | 置信度封顶 | ≤ 0.70 |
| R5 | 主张缺少独立判断 | 补 insufficient | 0.0 |

### 5.3 采集（修正版）

| 平台 | 真实实现 | 能力边界 |
|------|----------|----------|
| Bilibili | `httpx` 直连公开 API；全量主评论 `mode=2` cursor；楼中楼 `/x/v2/reply/reply`；失败回退 WBI 签名 | 匿名可采；深翻页需 Cookie，易触发 `-412` |
| 抖音 | 纯 HTTP，无浏览器；一级评论匿名（`a_bogus` 用占位 `"1"`）；**详情**需 `websign` 签名 + 登录态；楼中楼需登录态 | 一级评论可匿名，详情/楼中楼受限 |
| 小红书 | **Playwright 打开页面，拦截页面自身 XHR JSON**；滚动 14–500 次触发懒加载；`body.inner_text()` 仅用于识别登录墙 | 必须真实登录态；请求签名由页面 JS 生成 |

**表述纠正**：数据主体来自 XHR/JSON；DOM 仅用于登录墙判断与触发加载，不提取评论内容。网页正文提取另走 readability（旧版 trafilatura）。

## 6. 旧功能—新实现—保留/降级/删除

| 旧功能 | 旧实现 | 新实现 | 处置 | 说明 |
|--------|--------|--------|------|------|
| HTTP 路由 | FastAPI + Pydantic v2 | Fastify 5 + zod | 保留 | `/api/v1` 对齐；`/factcheck` 兼容别名 |
| 请求/响应契约 | Pydantic model | `packages/contracts` zod + `z.infer` | 保留 | 前后端同源 |
| 核查编排 | LangGraph 五节点 | TS evaluation pipeline | 改造 | 改为 6 维评价，保留 trace |
| 状态图回跳 | LangGraph 条件边 | 显式循环 + 轮次上限 | 保留语义 | 不引入图框架 |
| **LLM 客户端** | `llm/client.py`：OpenAI SDK，chat / chat_json / chat_stream，JSON 修复 1 次，重试 2 次 | `services/llm/client.ts`：原生 fetch 调 OpenAI-compatible；zod 校验 + 1 次修复 + 2 次重试；流式 SSE | **保留** | 唯一 LLM 出口，业务层不直接 fetch |
| **SSRF 防护** | `core/url_guard.py`：scheme 白名单 + 凭据拒绝 + DNS + 内网/回环阻断 | `services/net/guard.ts`：同规则 + 逐跳重定向校验 + 大小上限 | **保留并加强** | 所有用户 URL 与工具抓取前置校验 |
| **配置项** | `core/config.py` 30+ 项 | `config/env.ts` + zod 校验 + SQLite 覆盖 | **保留** | env 为默认值，设置页可覆盖 |
| 图谱校验 | Neo4j driver + Cypher | SQLite `entities` / `relations`，默认关闭 | 降级 | 关闭时必须标注“图谱不可用” |
| 关系库 | PostgreSQL + asyncpg | SQLite（better-sqlite3）+ migration + WAL | 替换 | 仓储接口隔离 |
| 快照存储 | JSONB 整包 | 规范化表 + `snapshot_json` | 保留 | 历史可回放 |
| 缓存 | Redis | 进程内 LRU | 替换 | 单进程足够 |
| 向量检索 | pgvector 占位（未使用） | 删除；FTS5 trigram | 删除 | 不做语义去重 |
| 正文抓取 | Scrapy + trafilatura | fetch + readability + linkedom | 降级 | 无浏览器；JS 站点明确报错 |
| 新闻搜索 | Google/Bing RSS + Redis | 同源 RSS + LRU + fast-xml-parser | 保留 | 见 9.2 Google 链接解码 |
| 社媒采集 | Python 适配器 + Playwright | TS collectors | 重写 | 见 9.1 能力矩阵 |
| 平台登录态 | Playwright storage_state | SQLite 凭据表 + 手动导入 Cookie | 降级 | 加密存储；过期检测保留 |
| 后台任务 | asyncio task + DB 状态 | job runner + DB 状态 + 幂等键 + 断点 | 保留 | 无 Celery |
| 导出 | openpyxl | exceljs 流式 | 保留 | 3 格式 + 评价维度 |
| 前端 | Vue3 + Element Plus | Vue3 + 自研 token 组件 | 改造 | 仅 13 处 el-* 标签，替换成本低 |
| 登录/JWT | 无 | 无 | 保留 | 绑定 127.0.0.1 |
| 历史记录 | PG 快照 | SQLite 快照 + 筛选 | 保留 | 平台/时间/关键词 |
| UI 冒烟 | Playwright Python | 接口级冒烟 | 降级 | Phase 5 手动清单 |

## 7. 评价模型可执行定义

### 7.1 六个维度

| key | 名称 | 权重 | 计分 | 数据依赖 | 适用 |
|-----|------|------|------|----------|------|
| `source_transparency` | 来源透明度 | 0.30 | 是 | 作者/机构、原文链接、发布时间、引用出处 | 通用 |
| `evidence_support` | 证据支撑 | 0.35 | 是 | 原文、数据、第三方来源 | 通用 |
| `timeliness` | 时效性 | 0.15 | 是 | 发布时间、更新时间、引用材料年代 | 通用 |
| `completeness` | 完整度/上下文 | 0.20 | 是 | 背景、多方说法、是否截取 | 通用 |
| `stance_emotion` | 立场与情绪 | — | 否 | 文本语气 | 通用（只描述） |
| `propagation_quality` | 传播质量 | — | 否 | 评论区异常、刷屏、水军迹象 | 仅社媒 |

权重和 = 1.00。

### 7.2 分数锚点（0–100）

| 分数 | 含义 |
|------|------|
| 0 | 完全缺失或无法判断 |
| 25 | 很弱：提到但无实质内容 |
| 50 | 一般：有部分信息但不完整 |
| 75 | 较好：信息清楚，有可核验线索 |
| 100 | 充分：完整、可追溯、多源一致 |

### 7.3 缺失处理

- 无数据 → `score: null` + `status: "unverifiable"`，**不记 0**（0 表示“确实很差”，不能与“没有数据”混淆）。
- 总分只对 `score != null` 的计分维度按权重**归一化**：
  `overall = Σ(score_i × weight_i) / Σ(weight_i)`，仅计入可用维度。
- 可用权重和 < 0.60 → 不输出总分，显示“数据不足，不计算总分”。
- 总分仅辅助，报告固定标注“总分不代表真伪判断”。

### 7.4 事实状态 6 值

| 值 | 判定条件 |
|----|----------|
| `supported` | 至少 2 条独立来源一致支持 |
| `partially_supported` | 有支持证据但覆盖不完整或来源单一 |
| `insufficient` | 有相关材料但不足以支撑核心说法 |
| `conflicting` | 存在至少 1 条明确反证或来源互相矛盾 |
| `unverifiable` | 没有任何可追溯来源 |
| `opinion` | 观点、预测、价值判断，不可事实核验 |

### 7.5 旧 4 值 → 新 6 值映射（兼容别名）

| 旧 verdict | 新 fact_status | 附加条件 |
|------------|----------------|----------|
| `true` | `supported` | 必须有 ≥2 独立来源，否则降为 partially_supported |
| `partially_true` | `partially_supported` | — |
| `false` | `conflicting` | 有明确反证时 |
| `false` | `insufficient` | 仅“未找到证据”时，不得直接判 false |
| `insufficient_evidence` | `insufficient` | 有材料但不足 |
| `insufficient_evidence` | `unverifiable` | 完全无来源 |
| —（新增） | `opinion` | 观点/预测 |

`/api/v1/factcheck` 兼容别名返回：旧字段结构（`verdict`/`confidence`/`claims`/`evidence`/`reasoning`）+ 新字段 `evaluation` 附加，`verdict` 由 `fact_status` 反推。文档与 UI 均标注“兼容接口，建议使用 `/api/v1/evaluations`”。

### 7.6 评价样例（Phase 2 测试基准）

| # | 输入 | 期望 |
|---|------|------|
| S1 | 带原文链接、作者、日期的官方通报，另有 2 家媒体转述 | source 85–100；evidence ≥75；status=supported |
| S2 | 社交平台截图，无链接无作者 | source ≤25；status=unverifiable；总分不计算或很低 |
| S3 | 引用 2019 年数据讨论 2026 年政策 | timeliness ≤25；报告提示“使用过时信息” |
| S4 | 只呈现单方说法、无对方回应 | completeness ≤50；局限性必含“单方说法” |
| S5 | 纯观点评论“我觉得这个政策不行” | status=opinion；不计事实分；stance=观点表达 |
| S6 | 评论区大量重复短句、账号名相似 | propagation_quality 标“疑似异常传播”；不影响事实分 |

## 8. 护栏迁移逐条对照

| 旧规则 | 新落点 | 测试用例 |
|--------|--------|----------|
| R0 无 claims → insufficient，conf ≤0.20 | 无 claims → 不计算总分，`status=insufficient`，报告写“未提取到可评价说法” | `guardrail.no_claims` |
| R1 无证据 + 图谱不足 → 降级，conf ≤0.25 | `evidence_support` 无任何来源时必须 `null`，不得给分；总分不计该维 | `guardrail.no_evidence` |
| R2 图谱矛盾 → 不得整体 true，conf ≤0.75 | 相关 claim `status=conflicting`；`evidence_support ≤ 40`；报告列出矛盾来源 | `guardrail.graph_contradiction` |
| R3 未覆盖主张 → 不得整体 true，conf ≤0.60 | 存在未覆盖 claim → `completeness ≤ 50`，局限性必含未覆盖项 | `guardrail.uncovered_claims` |
| R4 图谱不足 → conf ≤0.70 | `graph.available=false` → 报告固定写“图谱不可用，未做图谱校验”；**不扣分、不加分** | `guardrail.graph_unavailable` |
| R5 每条主张必须有结论 | 每条 claim 必须有 `status` + `evidence_ids`；缺失标 `unverifiable` | `guardrail.claim_completeness` |

**新增规则：**

| # | 规则 | 测试用例 |
|---|------|----------|
| R7 | `evidence_support ≥ 75` 必须 ≥2 个不同域名来源，否则封顶 74 | `guardrail.evidence_independence` |
| R8 | 非社媒内容不输出 `propagation_quality`（必须 null），禁止伪造评论区数据 | `guardrail.propagation_social_only` |
| R9 | 来源为未解析的 Google News 内部链接 → `source_transparency ≤ 50` 且标注“未解析为源站链接” | `guardrail.unresolved_source_link` |
| R10 | `stance_emotion` 只允许输出 label 枚举 + 强度，禁止“好/坏/可信/不可信”判断 | `guardrail.stance_descriptive_only` |
| R11 | 所有维度分必须能追溯到 `evidence_ids` 或明确标注“无来源”，禁止编造 | `guardrail.traceable_scores` |

## 9. 平台能力矩阵与两条降级路线

### 9.1 能力矩阵（能力按可用性验收，不按“全平台必成功”验收）

| 平台 | 详情 | 一级评论 | 楼中楼 | 登录 | 可选浏览器 |
|------|------|----------|--------|------|------------|
| Bilibili | 公开 API | 公开 API | 公开 API | 深翻页需要 | 不需要 |
| 抖音 | 需 websign + 登录 | 匿名可采 | 需登录 | 部分需要 | 不需要 |
| 小红书 | 需页面上下文或签名 | 同左 | 同左 | 必须 | **可能需要** |

### 9.2 小红书方案（P0 修复）

按优先级两条路线，Phase 3 先 spike 再定：

**路线 A（优先，无浏览器）**
- 评估纯算签名实现（`Spider_XHS` 同类算法：`x-s` / `x-t` / `x-s-common`）。
- 条件：真实登录 Cookie + 有效 `xsec_token` 能稳定拿到评论 JSON。
- 通过 → 默认能力，不装浏览器。

**路线 B（兜底，可选 Playwright）**
- `playwright` 放 `optionalDependencies`，默认不安装。
- 运行时检测：`import('playwright')` + 浏览器可用性。
- 未安装 → 返回 `CAPABILITY_UNAVAILABLE`，消息：“小红书采集需要安装可选组件，见 README「可选依赖」”，**不得伪造成功**。
- 浏览器数据目录：`data/browser-profiles/xhs`（gitignore），退出/失败后清理临时文件。

**对验收的影响（必须写进验收标准）**

- 双入口一致性验收按“当前可用能力”执行；XHS 未启用时不参与一致性验收。
- 能力矩阵在 `/api/v1/capabilities` 暴露 `available: boolean` + `reason`。
- README、启动脚本、设置页、manual-check 均标注“XHS 为可选能力”。

### 9.3 Google News 链接解码（P1 修复）

- 首选：Phase 3 spike 验证 npm `google-news-url-decoder`（若不可用则自实现 batchexecute 解码，与旧版同法）。
- 失败兜底：保留原始跳转 URL，`source_link_resolved=false`，前端提示“未解析为源站链接”，并按 R9 影响来源透明度。
- 测试：解析成功 / 解析失败 / 超时三条路径。

### 9.4 FTS5 中文检索（P1 修复）

- 启动时断言 `SELECT sqlite_version() ≥ 3.34`（trigram 要求），不满足则 fail fast。
- 建索引：`CREATE VIRTUAL TABLE ... USING fts5(..., tokenize='trigram')`。
- trigram 最短查询 3 字符；**< 3 字符自动回退** `LIKE '%q%'`（走普通索引/扫描，限制结果数）。
- 中文不额外分词，直接 3-gram 切分；英文与数字同样按 3-gram。
- 测试 5 条：2 字词（兜底）、3 字词、长句、数字、中英混合、无结果。

## 10. 技术选型与依赖清单

| 关注点 | 选择 | 说明 |
|--------|------|------|
| 运行时 | Node 22 + ESM | 原生 fetch / AbortSignal |
| 包管理 | pnpm workspace | 共享 contracts |
| 后端 | Fastify 5 | pino 内置 |
| 校验 | zod | 替代 Pydantic |
| DB | better-sqlite3 | 同步、单进程快，原生模块 |
| 检索 | FTS5 trigram | 见 9.4 |
| 抓取 | 原生 fetch + @mozilla/readability + linkedom | 无浏览器 |
| RSS | fast-xml-parser | |
| 导出 | exceljs | 流式 |
| 前端 | Vue3 + Vite + TS + Pinia + Router | 无 UI 框架 |
| 测试 | vitest | 前后端统一 |
| Lint | ESLint flat + max-lines 700 error | |

**依赖清单（含取舍）**

| 包 | 用途 | 原生 | 可否移除 | 备选 |
|----|------|------|----------|------|
| fastify | HTTP | 否 | 否 | 无 |
| better-sqlite3 | DB | 是（prebuild） | 否 | `node:sqlite`（实验性，Phase 2 对比） |
| zod | 校验 | 否 | 否 | 无 |
| @mozilla/readability | 正文 | 否 | 否 | 无 |
| linkedom | DOM | 否 | 否 | jsdom（更重） |
| fast-xml-parser | RSS | 否 | 否 | 自写正则（不可靠） |
| exceljs | xlsx | 否 | 否 | SheetJS CE（许可需评估） |
| pino | 日志 | 否 | 否 | fastify 内置 |
| playwright | 仅 XHS 兜底 | 是（浏览器） | 是 | 纯算签名（路线 A） |

## 11. 分层契约（双入口一致性的实现基础）

```text
HTTP routes ──┐
              ├──> services（唯一业务实现）──> repositories（SQLite）
agent tools ──┘
```

约束：

1. route 只做参数校验、鉴权（无）、响应序列化，禁止写业务逻辑。
2. tool 只做参数校验 + 调用 service，禁止直连 repository / DB。
3. 同一业务动作只有一个 service 方法，双入口传入同一参数必须得到同一结果。
4. 分页、去重、导出格式、终止条件均为确定性代码，不交给 LLM。
5. 验收用例：同一 URL 经 UI 与经 Agent 得到相同 `content_id` 与相同评论集合哈希。

## 12. Agent 错误分类与重试

| 错误码 | 可重试 | 用户消息 | 建议操作 |
|--------|--------|----------|----------|
| `INVALID_ARGUMENT` | 否 | 参数有误 | 修改输入 |
| `AUTH_REQUIRED` | 否 | 需要登录平台 | 导入登录态 |
| `RATE_LIMITED` | 是（≤2） | 请求过于频繁 | 稍后自动重试 |
| `NETWORK_TIMEOUT` | 是（≤2） | 网络超时 | 自动重试 |
| `PLATFORM_BLOCKED` | 否 | 平台风控拦截 | 换网络/稍后重试 |
| `EMPTY_RESULT` | 否 | 未获取到数据 | 换关键词或链接 |
| `MODEL_ERROR` | 是（可切备用模型） | 模型调用失败 | 切换模型重试 |
| `CAPABILITY_UNAVAILABLE` | 否 | 当前能力不可用 | 查看安装/登录指引 |
| `CANCELLED` | 否 | 已取消 | — |
| `INTERNAL` | 否 | 内部错误 | 反馈日志 ID |

默认策略：`maxSteps=8`、`maxToolCalls=12`、单工具 60s、整任务 10min、重试 2 次、退避 1s→2s→4s（上限 8s）、有副作用工具带幂等键。

错误结构：`{ code, message, retryable, suggestion, runId, toolName, retryCount }`。

## 13. 关键决策

1. **`codearts_proof` 放在仓库内**：阶段提交必须包含过程记录。
2. **旧历史不迁移**：PG 与 6 维模型不同构，README 明示。
3. **`factcheck` 兼容别名**：内部转 evaluation service，返回旧结构 + 新 `evaluation`。
4. **图谱默认关闭**：输出固定标注“图谱不可用”。
5. **小红书按 9.2 两路线**：先 spike 纯算签名，Playwright 仅可选兜底。
6. **移除 Element Plus**：旧项目仅 13 处 `el-*` 标签，自研 token 组件可一对一替换。
7. **评价引擎归 Phase 2**，导出在 Phase 3 依赖其结果。

## 14. 风险清单

| 风险 | 等级 | 缓解 |
|------|------|------|
| 小红书两条路线均失败 | P1 | 能力矩阵标未启用；双入口验收按能力可用；禁止伪造 |
| 抖音详情签名变更 | P1 | 一级评论仍可用；详情降级并提示 |
| Bilibili `-412` | P1 | 限速 + 冷却 + 明确错误码 |
| 大评论量阻塞事件循环 | P1 | 分批事务（每 500 条）、进度写入节流、导出流式 |
| Google 链接解码失败 | P2 | 保留原链接 + 显式提示 + R9 |
| FTS5 版本不支持 trigram | P1 | 启动断言；不满足则 fail fast 并给出升级说明 |
| 旧前端无测试 | P2 | 新前端对 composables/utils 补单测 |
| 模型能力差异 | P1 | 设置页能力探测 |

## 15. Phase 0 自检

- 文档完整：README / prompt / plan / notes / manual-check / review×2。
- 统计口径统一，数字可复算。
- 无密钥、无 Cookie、无评论原文。
- 未修改 `goodnews_python` 任何文件。
- 映射表覆盖需求第 8 节全部条目，并补齐 LLM / SSRF / 配置三项。