# Phase 0 笔记：旧项目审计、映射与决策

时间：2026-11-16 15:34

## 1. 环境事实

| 项 | 实测 |
|----|------|
| 工作目录 | `D:\goodnews` |
| 旧项目 | `D:\goodnews\goodnews_python`（含独立 `.git`，只读参考） |
| 新项目 | `D:\goodnews\goodnews_ts`（空目录） |
| Node | v22.20.0 |
| pnpm | 12.4.1 |
| git | 2.52.0.windows.1 |
| `goodnews_ts/.env` | **不存在**（Phase 5 推送前需用户补齐） |

实际路径与需求描述一致，无需重新映射。

## 2. 旧项目真实结构

```text
goodnews_python/
  backend/app/                     约 5018 行 Python
    main.py                        FastAPI 入口：lifespan、CORS、/api/v1
    api/v1/                        health / factcheck / search / social / graph
    core/config.py                 pydantic-settings，全部 env 集中
    core/url_guard.py              SSRF 防护（scheme + DNS + 内网/回环阻断）
    db/tables.py                   3 表：factcheck_records / social_fetch_records / social_fetch_jobs
    db/*repository.py              快照读写、任务状态
    graph/                         state 39 / prompts 136 / nodes 373 / guardrails 103 / builder 54 / ports 38
    knowledge_graph/               Neo4j repository + verifier + seed_data（41 实体 / 30 关系）
    llm/client.py                  OpenAI SDK 唯一出口：chat / chat_json / chat_stream
    models/                        factcheck / social / search / article / llm / common / health
    platforms/                     base 198 / bilibili 564 / douyin 850 / xiaohongshu 364 / browser 133
    platforms/douyin_js/           606KB JS 签名资源（a_bogus / secsdk / bdms）
    services/                      social_service / social_jobs / social_export / social_auth /
                                   search / article / evidence / factcheck / cache
    crawler/                       Scrapy spider + trafilatura 提取 + runner
  frontend/src/                    Vue3 + Vite + Pinia + Router + Element Plus
    views/                         Home 413 / Explore 276 / Social 908（已超 700 行上限）
    components/                    18 个，共约 3800 行
    composables/                   6 个
    stores/                        5 个
  tests/                           后端测试（README 标注 20 passed）
```

## 3. 旧项目关键行为（重构必须保留的语义）

### 3.1 核查链路

`fetch_article → extract_claims → retrieve_evidence → graph_verify →(可回跳)→ adjudicate`

- `graph_verify` 在证据覆盖不足时回跳 `retrieve_evidence`，最多 N 轮。
- 证据覆盖判定：证据数 ≥ min(3, 主张数) 且覆盖率 ≥ 0.75。
- 图谱已确认矛盾时不再回跳，直接裁决。
- `guardrails.py` 5 条确定性规则：
  1. 无证据且图谱不足 → 整体降级 `insufficient_evidence`；
  2. 图谱矛盾不允许整体 `true`；
  3. 存在未覆盖主张不允许整体 `true`；
  4. 图谱不足时置信度封顶 0.7；
  5. 每条主张必须有独立结论，缺失按证据不足处理。

### 3.2 采集

| 平台 | 数据来源 | 限制 |
|------|----------|------|
| Bilibili | 公开 API：`/x/v2/reply/main?mode=2` cursor 全量、`/x/v2/reply/reply` 楼中楼 | 深翻页触发 `-412`，需 Cookie / 限速 |
| 抖音 | 纯 HTTP：详情 + 一级评论；`ttwid` + `a_bogus`/`websign` 签名 | 详情与楼中楼需登录态；签名算法在 606KB JS 资源里 |
| 小红书 | Web API + 登录态 | 必须有真实登录态与有效 `xsec_token`，否则风控拦截 |

全部走 API/XHR JSON，没有 DOM 文本解析——新实现必须保持这一原则。

### 3.3 导出

- xlsx：两个 sheet（内容信息、评论明细），评论含层级、父 ID、点赞、回复数、时间。
- md：标题、平台、作者、链接、发布时间、采集时间、热度、简介、评论树。
- txt：纯文本同构版本。
- 均含来源链接与采集时间。

### 3.4 历史

- `factcheck_records`：完整响应 JSONB 快照 + verdict/confidence 索引列。
- `social_fetch_records`：规范化 DTO JSONB 快照 + 平台/内容 ID/时间索引列。
- `social_fetch_jobs`：后台任务状态（queued/running/completed/failed/cancelled）。

## 4. 旧功能—新实现—保留/降级/删除

| 旧功能 | 旧实现 | 新实现 | 处置 | 说明 |
|--------|--------|--------|------|------|
| HTTP 路由 | FastAPI + Pydantic v2 | Fastify 5 + zod | 保留 | `/api/v1` 路径与字段对齐；`/api/v1/factcheck` 保留为兼容别名 |
| 请求/响应契约 | Pydantic model | `packages/contracts` 内 zod schema + `z.infer` | 保留 | 前后端共享同一份 schema |
| 核查编排 | LangGraph 五节点 | TS evaluation pipeline：fetch → claims → evidence → (graph?) → dimensions → report | 改造 | 由“真假裁决”改为“6 维信息质量评价”，保留 trace 与确定性护栏 |
| 状态图回跳 | LangGraph 条件边 | 显式 `while` 控制 + 上限轮次 | 保留语义 | 不引入图框架，逻辑更可测 |
| 图谱校验 | Neo4j driver + Cypher | SQLite `entities` / `relations` 表，默认关闭 | 降级 | 未启用时结果必须写“图谱不可用”，禁止假装校验 |
| 关系库 | PostgreSQL 16 + asyncpg + SQLAlchemy | SQLite（better-sqlite3）+ SQL migration + WAL | 替换 | 仓储接口抽象，未来可换 PG |
| 快照存储 | JSONB 整包快照 | 规范化表 + `evaluations.snapshot_json` 快照列 | 保留 | 历史可回放 |
| 缓存 | Redis | 进程内 LRU（容量/TTL 可配） | 替换 | 单进程个人使用足够 |
| 向量检索 | pgvector 占位表（未使用） | 删除；全文检索用 FTS5 | 删除 | 不做语义去重 |
| 正文抓取 | Scrapy + scrapy-playwright + trafilatura | `fetch`（undici）+ `@mozilla/readability` + `linkedom` | 降级 | 不引入浏览器内核；JS 渲染站点明确提示失败原因 |
| 新闻搜索 | Google News RSS / Bing News RSS + Redis 缓存 | 同源 RSS + 内存 LRU + `fast-xml-parser` | 保留 | 无 key；Google 跳转链接解析失败时保留原链接 |
| 社媒采集 | Python 三平台适配器 + Playwright 登录 | TS collectors + Cookie 注入 | 重写 | 抖音签名移植列为 Phase 3 spike |
| 平台登录态 | Playwright 可见窗口 + storage_state 文件 | 服务端凭据表（SQLite）+ 手动导入 Cookie | 降级 | 不引入 Playwright；`xsec_token` / `ttwid` 同样由用户导入 |
| 后台任务 | 进程内 asyncio task + DB 状态 | 进程内 job runner + DB 状态 + 幂等键 + 断点字段 | 保留 | 不做 Celery 等价物 |
| 导出 | openpyxl | exceljs（流式 writer） | 保留 | 3 格式，字段覆盖旧版并增加评价维度 |
| 前端 | Vue3 + Element Plus | Vue3 + 自研轻量组件 + CSS tokens | 改造 | 移除 Element Plus，改为聊天式 UI + 手动工具页 |
| 登录/JWT | 无 | 仍无（本机个人使用） | 保留 | 绑定 127.0.0.1 |
| 历史记录 | PG 快照 + 两个查询接口 | SQLite 快照 + `history_query` 工具/页面 | 保留 | 支持平台/时间/关键词筛选 |
| UI 冒烟 | Playwright Python 脚本 | 不做浏览器自动化 | 降级 | Phase 5 用接口级冒烟 + 手动清单 |

## 5. 技术选型（Phase 1 落地）

| 关注点 | 选择 | 理由 |
|--------|------|------|
| 运行时 | Node 22 + ESM | 原生 fetch / AbortSignal / 内置 test runner 可用 |
| 包管理 | pnpm workspace | 单仓多包，前后端共享 contracts |
| 后端框架 | Fastify 5 | 轻量、schema 校验、pino 日志、静态托管 |
| 校验 | zod | 与 TS 类型同源，替代 Pydantic |
| DB | better-sqlite3 | 同步 API、单进程最快、无额外服务 |
| 全文检索 | SQLite FTS5 | 替代 pgvector 占位，支持历史/评论检索 |
| 抓取 | undici fetch + @mozilla/readability + linkedom | 轻量，无浏览器 |
| 导出 | exceljs | 流式写大文件 |
| 前端 | Vue 3 + Vite + TS + Pinia + Router | 沿用旧栈，不加 UI 框架 |
| 测试 | vitest + 少量 node:test | 前后端统一 |
| Lint | ESLint flat config（含 max-lines: 700 error） | 满足 9.4 硬约束 |

## 6. 关键决策与理由

1. **`codearts_proof` 放在 `goodnews_ts/` 内**：阶段提交必须包含过程记录，放在仓库外无法随 commit 回滚。
2. **不迁移旧数据**：旧库是 PostgreSQL，且旧历史与新 6 维评价模型不同构。新仓库 README 明确写“旧历史不迁移”，避免用户误解。
3. **`factcheck` 只做兼容别名**：内部直接调用 evaluation service，不再有独立裁决逻辑。
4. **图谱默认关闭**：新项目不依赖 Neo4j；`entities/relations` 表保留但默认空，输出必须标注“图谱不可用”。
5. **小红书登录态降级为 Cookie 导入**：避免引入 Playwright 这一重依赖；文档必须写明获取方式与隐私边界。
6. **抖音签名需 spike**：`a_bogus`/`websign` 依赖 606KB 混淆 JS，Phase 3 先做最小可行验证，失败则降级为“仅 Bilibili / 小红书可用 + 明确提示”，不伪造成功。
7. **移除 Element Plus**：旧 `SocialView.vue` 已 908 行，聊天式界面与旧表单组件复用率低；自研 token 化组件更符合 9.5 样式规范。

## 7. 风险清单

| 风险 | 等级 | 缓解 |
|------|------|------|
| 抖音签名算法移植失败 | P1 | Phase 3 spike；失败则能力表标注不可用，禁止伪造 |
| Bilibili 风控 `-412` | P1 | 限速 + 冷却 + 明确错误码 |
| 小红书必须真实 `xsec_token` | P1 | 引导导入 + 失败提示具体原因 |
| 大评论量导出内存 | P2 | exceljs 流式写 + 导出上限 + 进度 |
| RSS 源不稳定 | P2 | provider failover + 失败明示 |
| 旧前端无测试 | P1 | 新前端对 composables/纯函数补单测 |
| 前端 700 行约束 | P1 | ESLint max-lines error，页面拆分 |
| 模型能力差异（工具/视觉） | P1 | 设置页能力探测，不支持则明确提示 |

## 8. Phase 0 自检

- 文档结构完整：`README.md`、`prompt.md`、`plan.md`、`notes.md`、`manual-check.md`。
- 无密钥、无 Cookie、无评论原文。
- 映射表覆盖需求第 8 节全部条目（FastAPI / Pydantic / LangGraph / PostgreSQL / Neo4j / Redis / pgvector / Scrapy / 适配器 / 历史导出登录态）。
- 未修改 `goodnews_python` 任何文件（仅读取）。