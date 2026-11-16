# Phase 0 笔记：旧项目审计、映射与决策

时间：2026-11-16（记录时间；提交时间以 git log 为准）
状态：Phase 0 修订稿，第十二轮 1 项 P1 已修，待第十三轮复核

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
| 前端组件 | `frontend/src/components/*.vue`，18 个文件 | **3,216** | **2,812** |
| 前端页面 | `SocialView.vue` | **908** | **810** |
| 前端页面 | `HomeView.vue` / `ExploreView.vue` | 413 / 276 | 356 / 235 |

统计命令：

```bash
find backend/app -name '*.py' -print0 | xargs -0 wc -l | tail -1
find backend/app -name '*.py' -print0 | xargs -0 grep -c '[^[:space:]]' | awk -F: '{s+=$2} END{print s}'
wc -l frontend/src/views/SocialView.vue
grep -c '[^[:space:]]' frontend/src/views/SocialView.vue
```

> **口径差异说明**：`wc -l` 统计换行符，PowerShell `Measure-Object -Line` /
> `Get-Content` 数组计数按行元素计。13 个文件末尾无换行时，PowerShell 会比
> `wc -l` 多 13 行（`backend/app` 7,316 → 7,329）。两者不是矛盾，是换行符计数
> 方式不同。本文档统一采用 `wc -l` 口径，并同时给出非空行。
>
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
  backend/tests/                   8 个测试文件（README 标注 20 passed，本次未复跑）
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
| R1 | 无证据且图谱 insufficient | 整体降级 | confidence ≤ 0.25 |
| R2 | 图谱存在矛盾且整体 true | 改 partial/false | confidence ≤ 0.75 |
| R3 | 整体 true 但有未覆盖主张 | 改 partial | confidence ≤ 0.60 |
| R4 | 图谱 insufficient | 置信度封顶 | ≤ 0.70 |
| R5 | 主张缺少独立判断 | 补 insufficient | 0.0 |
| R6 | 无 claims | 提前返回 insufficient | confidence ≤ 0.20 |

> 编号与第 8 节一致（R1–R6），R0 为早期草稿编号，已废弃。

### 5.3 采集（修正版）

| 平台 | 真实实现 | 能力边界 |
|------|----------|----------|
| Bilibili | `httpx` 直连公开 API；全量主评论 `mode=2` cursor；楼中楼 `/x/v2/reply/reply`；失败回退 WBI 签名 | 匿名可采；深翻页需 Cookie，易触发 `-412` |
| 抖音 | 纯 HTTP，无浏览器；一级评论匿名（`a_bogus` 用占位 `"1"`，失败时用本地 JS 生成签名重试）；**详情**需 `websign` 签名 + 登录态；楼中楼需登录态 | 一级评论可匿名，详情/楼中楼受限 |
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
| 前端 | Vue3 + Element Plus | Vue3 + 自研 token 组件 | 改造 | 实测 42 处 `el-*`、12 种、10 个文件，替换成本可控 |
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

通用含义：

| 分数 | 含义 |
|------|------|
| 0 | 有材料但完全不可用（无关、伪造、明显错误） |
| 25 | 很弱：提到但无实质内容 |
| 50 | 一般：有部分信息但不完整 |
| 75 | 较好：信息清楚，有可核验线索 |
| 100 | 充分：完整、可追溯、多源一致 |

> **缺失与 0 的区别（优先级）**：无数据 / 无法判断一律 `score=null`，
> 按 7.3 处理，**不得记 0**；0 只用于“有材料且已判断，但质量完全不可用”。
> 7.3 的缺失规则优先于本表 0 档。
>
> **判定顺序（消除二义）**：
> 1. 先判 0 档：内容完全不可用（无关、伪造、已废止/被撤销）→ 直接 0，优先于其他档；
> 2. 否则按该维信息完整度选**唯一命中**的档；各维 25–100 档已改为互斥措辞
>    （如 75 档显式排除 100 档要素）；
> 3. 若输入组合不在表中（例如 source 有链接无时间），按**要素计数兜底**：
>    满足 4 项→100，3 项→75，2 项→50，1 项→25，0 项→null（无材料）；
> 4. 0 档不用于“信息少、过时、单方”等情形，这些落在 25–100。

**每维具体判定语句**（用于让不同实现给出一致分数）：

| 维度 | 0 | 25 | 50 | 75 | 100 |
|------|---|----|----|----|-----|
| `source_transparency` | 署名（含昵称/机构名）伪造或与内容无关 | 只有昵称，且无原文链接、无时间 | 有作者与时间，但无原始出处链接 | 作者 + 原文链接 + 时间齐全，但未标注引用出处或机构资质 | 上述齐全且标注引用出处与机构资质 |
| `evidence_support` | 有来源但与主张无关或纯属编造 | 仅作者自述 | 无原文/数据且有 1 条间接来源或二手转述；或有原文/数据但无任何第三方来源 | 有原文/数据 + ≥1 条第三方来源，但未达到 100 档 | ≥2 个不同域名独立来源一致 |
| `timeliness` | 内容完全不可用（引用已废止法规、数据被官方撤销） | 距评价时点 ≥ 5 年 | 距评价时点 2 年（含）至 5 年（不含） | 距评价时点 6 个月（含）至 2 年（不含） | 距评价时点 < 6 个月 |
| `completeness` | 有材料但与主题无关 | 无背景，且只呈现单方说法 | 有背景，但遗漏重要一方或只呈现单方 | 背景与多方说法基本齐全，但无反方回应或边界条件 | 上下文完整，含反方回应与边界条件 |
| `stance_emotion` | 不适用 | 不适用 | 不适用 | 不适用 | 不适用 |
| `propagation_quality` | 不适用 | 不适用 | 不适用 | 不适用 | 不适用 |

> 要素清单（用于兜底计数）：source = 署名、原文链接、时间、引用出处/资质；
> completeness = 背景、多方说法、反方回应、边界条件。

> 这两个维度不输出 `score`，只输出 label 与强度；"不适用"表示不参与锚点评分。
> 强度字段固定为 `intensity: 0–100` 整数，0 表示没有该特征，100 表示极强。
>
> **时间维度**使用左闭右开区间：`<6 个月`=100，`[6 个月, 2 年)`=75，
> `[2 年, 5 年)`=50，`≥5 年`=25。材料是否“说明了时效”不影响分数，只写入 `note`。

> 时间阈值可在配置中调整，但默认值必须固定并可测试；调整需更新本表与样例。

### 7.3 缺失处理

- 无数据 → `score: null` + `status: "unverifiable"`，**不记 0**（0 表示“确实很差”，不能与“没有数据”混淆）。
- 总分只对 `score != null` 的计分维度按权重**归一化**：
  `overall = Σ(score_i × weight_i) / Σ(weight_i)`，仅计入可用维度。
- 可用权重和 < 0.60 → 不输出总分，显示“数据不足，不计算总分”。
- 总分仅辅助，报告固定标注“总分不代表真伪判断”。
- **`confidence` 定义**：`confidence = overall / 100`（0–1）；`overall=null` 时
  `confidence=null`。兼容别名 `/factcheck` 在 `confidence=null` 时返回 `0` 并附
  `warnings`，**至少包含** `insufficient_for_confidence`，不得伪造高置信度。

### 7.4 事实状态 6 值

| 值 | 判定条件 |
|----|----------|
| `supported` | 至少 2 条独立来源一致支持 |
| `partially_supported` | 有支持证据但覆盖不完整或来源单一 |
| `insufficient` | 有相关材料但不足以支撑核心说法 |
| `conflicting` | 存在至少 1 条明确反证或来源互相矛盾 |
| `unverifiable` | 没有任何可追溯来源 |
| `opinion` | 观点、预测、价值判断，不可事实核验 |

> **特殊分支**：未抽取到任何 claims 时输出 `insufficient`，但必须带
> `reason="no_claims"`，不适用“有材料但不足”的常规定义；报告措辞固定为
> “未提取到可评价说法”。

### 7.5 旧 4 值 → 新 6 值映射（兼容别名）

| 旧 verdict | 新 fact_status | 附加条件 |
|------------|----------------|----------|
| `true` | `supported` | 必须有 ≥2 独立来源，否则降为 partially_supported |
| `partially_true` | `partially_supported` | — |
| `false` | `conflicting` | 必须有明确反证 |
| `insufficient_evidence` | `insufficient` | 有材料但不足 |
| `insufficient_evidence` | `unverifiable` | 完全无来源 |
| —（新增） | `opinion` | 观点/预测 |

**迁移说明**：旧记录里 `false` 但没有任何反证，属于旧版误判，**不参与上表映射**。
导入时按来源情况改写：有来源但不足以支撑 → `insufficient`；完全无来源 →
`unverifiable`；两种情况都加 `warnings: ["legacy_false_without_counter_evidence"]`，
并在历史页标注“旧版无证据判假，已重评”。

`/api/v1/factcheck` 兼容别名返回：旧字段结构（`verdict`/`confidence`/`claims`/`evidence`/`reasoning`）+ 新字段 `evaluation` 附加，`verdict` 由 `fact_status` 反推。文档与 UI 均标注“兼容接口，建议使用 `/api/v1/evaluations`”。

**有损兼容说明**：`insufficient` / `unverifiable` / `opinion` 都映射为旧值
`insufficient_evidence`，反推无法恢复原值。因此契约测试命名为
`contract.factcheck_alias_mapping`（不是 roundtrip），只断言下表的前向映射、
`evaluation.id` 相同，以及 `confidence` 的条件一致性（见下），不断言有损项可逆。

| 新 fact_status | 旧 verdict |
|----------------|------------|
| `supported` | `true` |
| `partially_supported` | `partially_true` |
| `conflicting` | `false` |
| `insufficient` / `unverifiable` | `insufficient_evidence` |
| `opinion` | `insufficient_evidence`（warnings 至少包含 `opinion_content`） |

测试要求：同一输入分别请求 `/evaluations` 与 `/factcheck`，断言 `verdict` 符合上表、`evaluation.id` 相同；`confidence` 按条件断言——新侧非 null 时两者相等，新侧为 null 时别名返回 `0` 且 `warnings` 必含 `insufficient_for_confidence`。

### 7.6 评价样例（Phase 2 测试基准）

| # | 输入 | 关键断言（每项为确定值） |
|---|------|--------------------------|
| S1 | 带原文链接、作者、日期的官方通报，另有 2 家**不同域名**媒体转述 | `source_transparency=100`；`evidence_support=100`；`status=supported`（本轮不断言 overall） |
| S2 | 社交截图，只有昵称，无原文链接、无可核验时间 | `source_transparency=25`；`evidence_support=null`；`timeliness=null`；`completeness=null`；`status=unverifiable`；可用权重 0.30 < 0.60 → `overall=null` |
| S3 | 引用 2019 年数据讨论 2026 年政策 | `timeliness=25`；`warnings` 必含 `outdated_material` |
| S4 | 有基本背景，但只呈现单方说法、无对方回应 | `completeness=50`；`limitations` 必含 `single_side` |
| S5 | 纯观点评论“我觉得这个政策不行” | `status=opinion`；`overall=null`、`confidence=null`；`stance_emotion.label=opinion` |
| S6 | 评论区大量重复短句、账号名相似 | `propagation_quality.label=suspicious`；与“同内容但无刷屏评论”的对照输入相比，`evidence_support` 不变 |
| S7 | 官方通报与另一权威来源就同一数据给出不同数值 | `status=conflicting`；`evidence_support=25`（R2 封顶，取 25 档）；报告并列两方数值与来源 |
| S8 | 有作者与发布时间、无原文链接的自媒体转述官方文件 | `status=partially_supported`；`source_transparency=50`；`evidence_support=50` |
| S9 | 2025 年 12 月发布、2026 年 11 月评价的年度统计 | `timeliness=75`（6–12 个月，未过时） |
| S10 | 单一媒体报道，有作者时间，但无原文链接、无数据、无第三方来源 | `status=insufficient`；`evidence_support=50`；`source_transparency=50` |
| S11 | 昵称明显伪造权威机构、无链接无时间 | `source_transparency=0`（0 档优先于 25 档）；其他维度按实际材料判定 |

覆盖矩阵：`supported`=S1，`unverifiable`=S2，时效边界=S3/S9，`conflicting`=S7，`partially_supported`=S8，`opinion`=S5，`insufficient`=S10（有材料但不足）与 R6（无 claims 特殊分支，`reason=no_claims`）；`completeness` 边界=S4；`propagation`=S6；0 档优先级=S11。

> **S8 与 S10 的边界判定**：两者都是单来源，区别在“是否有可核验的核心事实线索”。
> S8 能指向具体官方文件（部分支持，`partially_supported`）；S10 只有媒体叙述、
> 无原文链接与数据（`insufficient`）。
>
> **封顶优先于档位语义**：S7 的 `evidence_support=25` 来自 R2 封顶，不是
> “仅作者自述”档位含义；报告必须说明这是“冲突导致的封顶”。

### 7.7 枚举与标签（固定值，禁止自由文本）

| 类型 | 允许值 |
|------|--------|
| `warnings` | `outdated_material` / `unresolved_source_link` / `legacy_false_without_counter_evidence` / `opinion_content` / `insufficient_for_confidence` |
| `limitations` | `single_side` / `missing_background` / `truncated_excerpt` / `graph_unavailable` / `uncovered_claims` |
| `reason` | `no_claims`（仅此一个，其余原因用 `warnings` 表达） |
| `stance_emotion.label` | `neutral` / `opinion` / `emotional` / `incitement` |
| `propagation_quality.label` | `normal` / `suspicious` / `abnormal` |
| `fact_status` | 6 值见 7.4 |

新增标签必须同时更新本表与对应快照测试。R3 的“局限性必含未覆盖项”要求
`limitations` **必含** `uncovered_claims`（可与其他值并存）；R6 固定使用
`reason="no_claims"`；R4 要求 `limitations` **必含** `graph_unavailable`。

### 7.8 维度对象 schema

```ts
type DimensionKey =
  | 'source_transparency' | 'evidence_support' | 'timeliness'
  | 'completeness' | 'stance_emotion' | 'propagation_quality'

type ScoredDimension =
  | { key: 'source_transparency'; score: number | null; status: 'scored' | 'unverifiable'; evidence_ids: string[]; note?: string }
  | { key: 'evidence_support';    score: number | null; status: 'scored' | 'unverifiable'; evidence_ids: string[]; note?: string }
  | { key: 'timeliness';          score: number | null; status: 'scored' | 'unverifiable'; evidence_ids: string[]; note?: string }
  | { key: 'completeness';        score: number | null; status: 'scored' | 'unverifiable'; evidence_ids: string[]; note?: string }

type StanceDimension = {
  key: 'stance_emotion'
  score: null
  status: 'not_applicable'
  label: 'neutral' | 'opinion' | 'emotional' | 'incitement'
  intensity: number               // 0–100 整数
  evidence_ids: string[]
  note?: string
}

type PropagationDimension = {
  key: 'propagation_quality'
  score: null
  status: 'not_applicable'
  label: 'normal' | 'suspicious' | 'abnormal'
  intensity: number               // 0–100 整数
  evidence_ids: string[]
  note?: string
}

type DimensionResult = ScoredDimension | StanceDimension | PropagationDimension

type EvaluationResult = {
  id: string
  fact_status: 'supported' | 'partially_supported' | 'insufficient'
             | 'conflicting' | 'unverifiable' | 'opinion'
  overall: number | null           // 可用权重 < 0.60 时为 null
  confidence: number | null        // overall / 100；overall=null 时为 null
  dimensions: DimensionResult[]
  claims: Array<{
    id: string
    text: string
    fact_status: 'supported' | 'partially_supported' | 'insufficient'
               | 'conflicting' | 'unverifiable' | 'opinion'
    evidence_ids: string[]
  }>
  warnings: string[]
  limitations: string[]
  reason?: 'no_claims'
  summary: string                  // 一句话结论
  created_at: string
}
```

约束：

- `status=scored` 时 `score` 必须非 null；`status=unverifiable` 时 `score=null`
  且 `evidence_ids=[]`。
- `label` 按 key 判别，`stance_emotion` 不得出现 `normal`/`suspicious`/`abnormal`。
- `intensity` 仅 stance/propagation 有，必须是 0–100 整数。
- `evidence_ids` 可引用输入材料自身的 `content_id`（用户提供的内容即来源之一），
  但不得为空数组却给分。

## 8. 护栏迁移逐条对照

> 编号说明：旧代码实际有 6 条规则。本表按执行顺序编为 R1–R6；原稿把“无 claims
> 提前返回”写作 R0，现统一改为 R6，避免与新增规则 R7–R11 之间出现空号。R0
> 不再使用。

| 旧规则（代码顺序） | 新落点 | 测试用例 |
|--------|--------|----------|
| R1 无证据 + 图谱不足 → 降级，conf ≤0.25（`guardrails.py:54-57`） | `evidence_support` 无任何来源时必须 `null`，不得给分；总分不计该维 | `guardrail.no_evidence` |
| R2 图谱矛盾 → 不得整体 true，conf ≤0.75（`:60-72`） | 相关 claim `status=conflicting`；`evidence_support` 封顶 25（封顶值即 25，不按比例换算）；报告列出矛盾来源 | `guardrail.graph_contradiction` |
| R3 未覆盖主张 → 不得整体 true，conf ≤0.60（`:75-78`） | 存在未覆盖 claim → `completeness ≤ 50`，`limitations` 必含 `uncovered_claims` | `guardrail.uncovered_claims` |
| R4 图谱不足 → conf ≤0.70（`:81-83`） | `graph.available=false` → 报告固定写“图谱不可用，未做图谱校验”，`limitations` 必含 `graph_unavailable`；**不扣分、不加分** | `guardrail.graph_unavailable` |
| R5 每条主张必须有结论（`:86-100`） | 每条 claim 必须有 `status` + `evidence_ids`；缺失标 `unverifiable` | `guardrail.claim_completeness` |
| R6 无 claims → insufficient，conf ≤0.20（`:28-32`，提前返回） | 无 claims → 不计算总分，`status=insufficient` + `reason=no_claims`，报告写“未提取到可评价说法” | `guardrail.no_claims` |

**新增规则：**

| # | 规则 | 测试用例 |
|---|------|----------|
| R7 | `evidence_support ≥ 75` 必须 ≥2 个不同域名来源，否则封顶 50（不高于 74 的最大锚点） | `guardrail.evidence_independence` |
| R8 | 非社媒内容 `propagation_quality` 必须 `status=not_applicable`、`score=null`、不输出 `label`，禁止伪造评论区数据 | `guardrail.propagation_social_only` |
| R9 | 来源为未解析的 Google News 内部链接 → `source_transparency ≤ 50` 且标注“未解析为源站链接” | `guardrail.unresolved_source_link` |
| R10 | `stance_emotion` 只允许输出 label 枚举 + 强度，禁止“好/坏/可信/不可信/真实/虚假/骗/洗白”等判断词（禁用词表固定，新增需评审） | `guardrail.stance_descriptive_only` |
| R11 | 每个计分维度必须提供 `evidence_ids`，否则 `score=null` + `status=unverifiable`；禁止无来源给分 | `guardrail.traceable_scores` |

## 9. 平台能力矩阵与两条降级路线

### 9.1 能力矩阵（能力按可用性验收，不按“全平台必成功”验收）

| 平台 | 详情 | 一级评论 | 楼中楼 | 登录 | 可选浏览器 |
|------|------|----------|--------|------|------------|
| Bilibili | 公开 API | 公开 API | 公开 API | 深翻页需要 | 不需要 |
| 抖音 | 需 websign + 登录 | 匿名可采 | 需登录 | 部分需要 | 不需要 |
| 小红书 | 需页面上下文或签名 | 同左 | 同左 | 必须 | **可能需要** |

### 9.2 小红书方案（P0 修复）

按优先级两条路线，Phase 3 先 spike 再定：

**路线 A（优先，无浏览器；未验证，Phase 3 spike gate）**
- 状态：**假设，未跑通**。不得作为默认承诺。
- `Spike gate`：Phase 3 第一步，用真实登录 Cookie + 有效 `xsec_token` 走纯 HTTP，连续 3 次成功取得一级评论与楼中楼 JSON，且字段与旧版一致。
- 通过 → 成为默认能力，能力矩阵标 `requiresOptionalBrowser=false`。
- 失败 → 不承诺纯算签名，直接启用路线 B，能力矩阵标 `requiresOptionalBrowser=true`。
- **spike 通过前，README / UI / 验收文档均不得宣称“小红书无需浏览器”。**

**路线 B（兜底，可选 Playwright）**
- `playwright` 放 `optionalDependencies`，默认不安装。
- 运行时检测：`import('playwright')` + 浏览器可用性。
- 未安装 → 返回 `CAPABILITY_UNAVAILABLE`，消息：“小红书采集需要安装可选组件，见 README「可选依赖」”，**不得伪造成功**。
- 浏览器数据目录：`data/browser-profiles/xhs`（gitignore），退出/失败后清理临时文件。

**对验收的影响（必须写进验收标准）**

- 双入口一致性验收按“当前可用能力”执行；XHS 未启用时不参与一致性验收。
- 能力矩阵在 `/api/v1/capabilities` 暴露 `available: boolean` + `reason`，`reason` 取值固定为 `ok` / `not_installed` / `not_logged_in` / `platform_unavailable`；调用失败时返回错误码 `CAPABILITY_UNAVAILABLE`。
- README、启动脚本、设置页、manual-check 均标注“XHS 为可选能力”。

### 9.3 Google News 链接解码（P1 修复）

- 状态：**未验证，需 Phase 3 spike**。旧版依赖 `googlenewsdecoder`，Node 侧尚无等价实现。
- 首选：Phase 3 spike 验证 npm `google-news-url-decoder` 的可用性、维护状态与许可证；不可用则自实现 batchexecute 解码（与旧版同法）。
- 失败兜底：保留原始跳转 URL，`source_link_resolved=false`，前端提示“未解析为源站链接”，并按 R9 影响来源透明度。
- 测试设计（三条，Phase 3 实现）：
  1. **成功**：已知可解析的 Google News RSS 链接 → 输出源站域名，且非 `news.google.com`。
  2. **失败**：构造非法/过期链接 → 不抛 500，返回原 URL + `resolved=false`，提示文案命中。
  3. **超时**：mock 3s 超时 → 整体热点接口仍返回其余条目，该条目标记未解析。

### 9.4 FTS5 中文检索（P1 修复）

- 状态：**方案层可行，运行层未实测**。
- **阶段归属**：Phase 1 只做依赖探针（安装 better-sqlite3 后执行
  `SELECT sqlite_version()` 与 `CREATE VIRTUAL TABLE _fts_probe USING fts5(x, tokenize='trigram')`，
  记录结果，不建业务表）；**Phase 2 migration 启动时强制断言**，不满足则 fail fast。
- Phase 2 断言内容：
  1. `sqlite_version() ≥ 3.34`；
  2. trigram 建表成功；
  3. 若失败 → 进程启动失败，错误码 `FTS_UNAVAILABLE`，README 给出升级/替换说明
     （备选：`node:sqlite` 或外部分词 + unicode61）。
- 建索引：`CREATE VIRTUAL TABLE ... USING fts5(..., tokenize='trigram')`。
- trigram 最短查询 3 字符；**< 3 字符自动回退** `LIKE '%q%'`（限制结果数，避免全表扫描放大）。
- 中文不额外分词，直接 3-gram 切分；英文与数字同样按 3-gram。
- 测试 6 类：2 字词（触发兜底）、3 字词、长句、纯数字、中英混合、无结果。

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
6. **移除 Element Plus**：实测 42 处 `el-*` 标签、12 种组件、10 个文件（`main.ts` 全量注册），自研 token 组件可一对一替换，决策不变。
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

- 文档完整：README / prompt / plan / notes / manual-check / review。
- 统计口径统一：每项给总行 + 非空行 + 统计命令 + PowerShell 差异说明。
- 无密钥、无 Cookie、无评论原文。
- 未修改 `goodnews_python` 任何文件。
- 映射表覆盖需求第 8 节全部条目，并补齐 LLM / SSRF / 配置三项。
- 第三轮复核 8 项 P1 已修：
  1. XHS 路线 A 标注 spike gate，未通过前不作承诺；
  2. Google News 解码标注未验证 + 三条测试设计；
  3. FTS5 要求实测版本 + 启动 fail fast；
  4. 补每维判定语句，S2 改为确定值断言；
  5. 样例补 S7–S10，覆盖 conflicting / partially_supported / timeliness / insufficient；
  6. 统计表补非空列与口径说明；
  7. 性能 DoD 改为可度量指标；
  8. 状态文档统一。
- 第四轮复核 5 项 P1 已修：
  1. S2 输入改为“只有昵称”，与锚点 25 档一致；completeness 显式 null；
  2. HomeView / ExploreView 非空行更正为 356 / 235；
  3. 护栏编号全仓统一为 R1–R6（5.2 与第 8 节一致，R0 废弃）；
  4. FTS5 归属改为“Phase 1 探针 + Phase 2 强制断言”，消除阶段边界冲突；
  5. S7 封顶值改为 25（落在锚点上），表头改为“关键断言”。
- 第四轮 P2 已处理：新增 S10 覆盖 insufficient；兼容别名改为有损映射并改名测试；S1/S8 输入补齐锚点条件；性能 DoD 增加环境说明。
- 第五轮复核 3 项 P1 已修：
  1. plan / README 状态统一为“第五轮已修，待第六轮”，并消除 plan 内部矛盾；
  2. S10 `source_transparency` 由 75 改为 50（无原文链接对应 50 档）；
  3. `el-*` 数量由“13 处”更正为 42 处 / 12 种 / 10 个文件。
- 第五轮 P2 已处理：S4 输入补“有基本背景”；false→insufficient 移出映射表改为迁移修正；R7 封顶改为 50；7.4 补 no_claims 特殊分支；新增 7.7 枚举表；tests 路径更正为 `backend/tests/`；时间戳改为记录时间并指向 git log。
- 第六轮复核 2 项 P1 已修：
  1. 7.7 limitations 增 `uncovered_claims`、`warnings` 增 `insufficient_for_confidence`、新增 `reason` 枚举，R3/R6 值域闭合；
  2. 7.3 定义 `confidence = overall/100`，`overall=null` 时 `confidence=null`，兼容别名返回 0 + warning。
- 第六轮 P2 已处理：S7 封顶语义说明；S8/S10 边界判定句；迁移说明分 `insufficient` / `unverifiable`；7.2 stance/propagation 改“不适用”；completeness 笔误；时间戳；review 份数；评审文件名规范；Phase 2 路由处置表述。
- 第七轮复核 1 项 P1 已修：`confidence` 断言改为条件化（新侧非 null 时相等；null 时别名返回 0 且必含 `insufficient_for_confidence`）。
- 第七轮 P2 已处理：manual-check 份数改六；列表换行；`intensity` 定义 0–100；R2 封顶写明即 25；路线 A 措辞改为“假定无需浏览器”；`/capabilities.reason` 定义枚举。
- 第八轮复核 1 项 P1 已修：7.2 的 0 档改为“有材料但完全不可用”，并明确 7.3 的 `null` 规则优先、0 档不用于缺失场景；同时给 timeliness 补齐档位、消除边界重叠。
- 第八轮 P2 已处理：warnings 写法统一“至少包含”；R11 改为 `evidence_ids` 缺失即 null；R10 补禁用词表；R4 绑定 `graph_unavailable`；新增 7.8 维度对象 schema；manual-check 不再写死份数；plan 提交状态与第二/三轮证据链说明。
- 第九轮复核 1 项 P1 已修：timeliness 0 档与 25 档重叠（S3 有二义）；0 档改为“引用废止法规/数据被撤销”，25 档承接“5 年以上材料”，并新增“多档重叠取最高档、0 档不与过时混用”的通用规则。
- 第九轮 P2 已处理：边界表述改“取高档（含边界）”；7.8 改为按 key 判别联合并补 `EvaluationResult` 顶层 schema；R11 说明 `evidence_ids` 可引用输入内容；R8 明确 `status=not_applicable`；S5 补 `overall=null`；S6 补对照基线；S7 统一“取 25 档”；7.7 改“必含”；S1 理由简化；统计命令补 awk 求和；列表换行；提交表述与抖音签名重试补全。
- 第十轮复核 1 项 P1 已修：删除“取最高档”规则，改为“0 档优先 → 否则按区间唯一命中”；timeliness 改为互斥左闭右开区间（`<6月`/`[6月,2年)`/`[2年,5年)`/`≥5年`），消除 5 年整二义；新增 S11 覆盖“伪造且信息少”时 0 档优先。
- 第十轮 P2 已处理：`ScoredDimension` 改为 4 个字面量成员；50 档冗余描述删除；`reason` 只保留 `no_claims`；列表粘连修正。
- 第十一轮复核 1 项 P1 已修：source / evidence / completeness 的 75 与 100 档原为包含关系（S1 可判 75 或 100）；改为互斥措辞（75 档显式排除 100 档要素），并在判定顺序中写明“25–100 档互斥”。
- 第十一轮 P2 已处理：样例数统一为 11 条（S1–S11）；0 档“署名”明确含昵称/机构名；25 档“或”改“且”。
- 第十二轮复核 1 项 P1 已修：evidence 的 50 档与 75 档在“有原文 + 1 条第三方二手转述”上重叠；50 档补“无原文/数据”，75 档改为“≥1 条独立（非转述）第三方来源，但未达到 100 档”。
- 第十二轮 P2 已处理：新增 source/completeness 要素计数兜底，消除“有链接无时间”“无背景但多方”等覆盖空洞；修订记录列表换行。