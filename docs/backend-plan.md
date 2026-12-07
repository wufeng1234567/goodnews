# 后端规划（goodnews_ts）

时间：2026-11-16
状态：Phase 0 规划稿，随 Phase 1 起实施
定位：个人本机使用的单进程服务，**无认证、无用户管理、无多租户**。

## 1. 边界

### 做

- 单用户、单进程、默认绑定 `127.0.0.1`。
- 手动 UI 与 Agent 工具共用同一套 service。
- SQLite 持久化（WAL + FTS5），本地文件存储上传与导出。
- 采集任务、评价、导出、历史回放、模型配置。

### 不做

- 不做注册、登录、JWT、Session、OAuth、角色权限、管理后台。
- 不做多租户、团队空间、共享链接。
- 不做云同步、远程访问、公网部署。
- 不引入 Redis / PostgreSQL / Neo4j / Docker / JVM 作为运行时必需依赖。
- 不向终端用户暴露 shell、文件写入、任意代码执行、任意网络请求能力。

### 无认证下的安全底线

没有登录不等于没有攻击面。本地服务仍要防：

| 风险                             | 措施                                                                                                                                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DNS rebinding / 跨站请求本地服务 | `Host` 只允许 `127.0.0.1` / `localhost` / `[::1]`；**检测到非回环绑定直接拒绝启动**；写操作 `Origin` 必须命中本地白名单，**缺失或 `null` 一律 403**；叠加 `Sec-Fetch-Site: same-origin\|none`     |
| SSRF                             | `net/guard`：scheme 白名单、DNS 解析、内网/回环/保留地址阻断、**DNS pinning（undici `lookup` 钩子，防 TOCTOU）**、逐跳重定向重新校验、响应体大小上限；IPv4-mapped IPv6（`::ffff:`）先规范化再判断 |
| 路径遍历                         | 导出/上传文件名只由服务端生成；下载前 `path.resolve` 并校验 `startsWith(exportsDir)`                                                                                                              |
| 上传攻击                         | 类型白名单（jpg/png/webp）+ `file-type` magic bytes + `image-size` 尺寸/像素上限；单图、总量、数量三重限制                                                                                        |
| 凭据泄漏                         | API Key 存 env 或 SQLite `settings`（**AES-256-GCM 加密，密钥文件独立存放并 gitignore**）；接口只返回掩码；日志脱敏                                                                               |
| 资源耗尽                         | body 大小限制、并发任务上限、评论/导出条数上限、单次评价 LLM 调用次数与 Token 预算                                                                                                                |

> 说明：不引入 CSRF token，是因为没有 Cookie 会话；改为 `Host` + `Origin` + `Sec-Fetch-Site` 三重校验。
> 本机其他进程可直接调用 API，这是无认证的真实边界，README 需明确说明。

## 2. 目录结构（apps/server）

```text
apps/server/src/
  main.ts                     # 进程入口：加载配置、启动、信号处理、优雅退出
  app.ts                      # 组装 Fastify、插件、路由、错误处理
  config/
    env.ts                    # zod 校验环境变量（默认值来源）
    runtime.ts                # 运行时配置：env -> SQLite settings 覆盖
  plugins/
    db.ts                     # better-sqlite3 连接、PRAGMA、migration 执行
    security.ts               # Host/Origin 校验、CORS、body 限制
    error-handler.ts          # 统一错误映射与响应
    static.ts                 # 生产模式托管 apps/web/dist
    request-id.ts             # requestId 注入
  api/
    routes/
      health.ts               # GET /api/v1/health
      capabilities.ts         # GET /api/v1/capabilities
      evaluations.ts          # POST /api/v1/evaluations、GET /:id
      factcheck.ts            # POST /api/v1/factcheck（兼容别名）
      comments.ts             # POST /comments/fetch、/comments/jobs、GET /jobs/:id、取消
      hot.ts                  # POST /hot、GET /hot/history
      exports.ts              # POST /exports、GET /exports/:id、下载
      history.ts              # GET /history、GET /history/:id
      models.ts               # GET/PUT /models、POST /models/test
      graph.ts                # GET /graph/stats（缓存）
      agent.ts                # POST /agent/runs、SSE 事件流、取消/重试
    schemas/                  # zod 请求/响应 schema（与 contracts 同源）
  services/
    evaluation/               # 评价 pipeline、要素计分、护栏、报告
    comments/                 # 评论采集编排
    hot/                      # 热点与新闻搜索聚合（自研 + Web Search）
    export/                   # xlsx/md/txt 生成
    graph/                    # 图谱校验（checker、loader、predicate-meta）
    history/                  # 历史查询与回放
    model-config/             # 模型配置与能力探测
    credentials/              # 平台登录态（加密存储）
  collectors/
    base.ts                   # 采集器接口、错误分类、限速
    bilibili.ts
    douyin.ts
    xiaohongshu.ts            # 可选能力，未启用返回 CAPABILITY_UNAVAILABLE
  infra/
    db/
      migrations/             # 编号 SQL migration
      repositories/           # 仓储接口与实现
      fts.ts                  # FTS5 建表与查询（历史/评论）
    llm/
      client.ts               # OpenAI-compatible 客户端（undici）
      capabilities.ts         # 文本/工具/视觉探测
      prompts.ts              # Prompt 按需加载
    net/
      guard.ts                # SSRF 防护
      fetch.ts                # undici 封装：超时、重定向、大小限制
    cache/lru.ts
    queue/job-runner.ts       # 进程内任务队列
    files/
      uploads.ts              # 图片临时文件、清理策略
      exports.ts              # 导出文件落盘与清理
    logger.ts                 # pino 配置与脱敏
  workers/
    export-worker.ts          # 导出专用 worker（独立只读连接）
  agent/
    runtime.ts                # tool loop、状态机、错误重试
    tools/                    # 白名单业务工具
    events.ts                 # 生成式 UI 事件协议
```

## 3. 数据模型

### 分层与依赖方向

```text
api/routes → services → ports ← infra（实现 port）
                          ↑
                    agent/tools
```

强制规则（ESLint `no-restricted-imports`）：

- `api/` 只能 import `services/` 与 `contracts`，禁止 import `infra/db`；
- `agent/tools` 只能 import `services/`，禁止 import `infra/db/repositories` 与 `collectors`；
- `infra/db/repositories` 只允许 `services/` 与 `workers/` import；
- `workers/` 只依赖 `infra/` 与纯函数，不依赖 `api/`。

### 业务表

| 表                      | 关键字段                                                                                                                                                                               | 用途                                               |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `contents`              | id、platform、content_id、url、title、author、published_at、collected_at、raw_json；`UNIQUE(platform, content_id)`                                                                     | 采集内容快照；重复采集 upsert                      |
| `comments`              | id、content_id（FK→contents.id）、platform_comment_id、parent_platform_id、text、like_count、reply_count、published_at、depth、collected_at；`UNIQUE(content_id, platform_comment_id)` | 评论与楼中楼；`parent_platform_id` 指向平台评论 ID |
| `hot_items`             | id、keyword、title、summary、source、url、published_at、provider、fetched_at；`UNIQUE(provider, url)`                                                                                  | 热点条目                                           |
| `evaluations`           | id、content_id、platform、source_url、title、fact_status、overall、confidence、summary、snapshot_json、created_at；索引 `(platform, created_at)`                                       | 评价快照；平台/标题列用于历史筛选，避免扫 JSON     |
| `evaluation_dimensions` | evaluation_id、dimension_key、score、status、label、intensity、elements_json、note                                                                                                     | 维度结果与要素明细                                 |
| `claims`                | id、evaluation_id、text、fact_status                                                                                                                                                   | 关键说法；证据关系单向存于 `evidence`              |
| `evidence`              | id、evaluation_id、claim_id、url、title、snippet、source_domain、retrieved_at                                                                                                          | 证据                                               |
| `exports`               | id、target_type、target_id、format、file_path、status、progress、cursor_json、idempotency_key、error、created_at、updated_at；`CHECK(format IN ('xlsx','md','txt'))`                   | 导出任务与产物，支持断点                           |
| `jobs`                  | id、type、status、progress、cursor_json、total、error、idempotency_key、created_at、updated_at、finished_at；`CHECK(status IN (...))`                                                  | 采集类后台任务                                     |
| `settings`              | key、value_json、encrypted、updated_at                                                                                                                                                 | 模型配置等；`encrypted=1` 时值加密                 |
| `platform_credentials`  | platform PK、cookie_encrypted、xsec_token_encrypted、expires_at、updated_at                                                                                                            | 平台登录态（AES-GCM）                              |
| `agent_sessions`        | id、title、created_at、updated_at                                                                                                                                                      | 会话                                               |
| `agent_runs`            | id、session_id、status、steps_json、tool_calls_json、error_json、started_at、finished_at                                                                                               | 运行记录                                           |

### 图谱表（见 notes 9.5）

`entities`、`entity_aliases`、`relations`、`predicate_meta`。

### SQLite 约定

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 300;          -- 锁竞争时最多等 300ms，避免同步阻塞 5s
PRAGMA foreign_keys = ON;
PRAGMA cache_size = -8000;
PRAGMA wal_autocheckpoint = 1000;
```

- migration 表 `schema_migrations(version, applied_at)`，只增不改。
- 批量写入每 500 条一个事务，写进度节流（≥200ms 一次）。
- 评论表索引：`(content_id)`、`(content_id, depth)`、`(published_at)`。
- FTS5：`comments_fts`、`contents_fts`，trigram + `<3 字符` LIKE 兜底。

### 写路径与事件循环（P0 约束）

better-sqlite3 是同步 API，`busy_timeout` 过长会同步阻塞主线程。必须遵守：

| 规则     | 做法                                                                                                  |
| -------- | ----------------------------------------------------------------------------------------------------- |
| 单写者   | 所有写操作进入进程内单写队列，串行执行；禁止并发写连接                                                |
| 短等待   | `busy_timeout = 300`；捕获 `SQLITE_BUSY` 后异步退避重试（10ms/50ms/200ms），不阻塞主线程              |
| 批次让出 | 采集每批 500 条后 `await new Promise(r => setImmediate(r))`；单批同步时间预算 ≤ 8ms，超预算则减小批次 |
| 导出分页 | 必须 keyset：`WHERE rowid > ? ORDER BY rowid LIMIT 500`，禁止 `OFFSET`                                |
| 导出隔离 | `worker_threads` + 独立只读连接（`query_only=1`），主线程只读内存状态                                 |
| WAL 回收 | 任务结束后 `PRAGMA wal_checkpoint(PASSIVE)`；监控 `-wal` 文件大小                                     |
| health   | 只做 `SELECT 1` + 内存标志 + 缓存值；禁止写探测、禁止触发图谱懒加载                                   |

## 4. API 设计

统一前缀 `/api/v1`，统一响应：

```ts
type ApiError = {
  code: string // 与 Agent 错误码一致
  message: string // 用户可读
  retryable: boolean
  suggestion: string
  requestId: string
  details?: unknown // 仅开发模式
}
```

| 方法与路径                         | 用途                                                           |
| ---------------------------------- | -------------------------------------------------------------- |
| `GET /health`                      | DB、FTS、LLM 配置、图谱 stats（缓存值）                        |
| `GET /capabilities`                | 平台与模型能力矩阵（available + reason）                       |
| `POST /evaluations`                | 创建评价                                                       |
| `GET /evaluations/:id`             | 评价结果                                                       |
| `POST /factcheck`                  | 兼容别名，内部转 evaluation                                    |
| `POST /comments/fetch`             | 单条内容评论预览                                               |
| `POST /comments/jobs`              | 创建全量采集任务                                               |
| `GET /comments/jobs/:id`           | 任务状态与进度                                                 |
| `POST /comments/jobs/:id/cancel`   | 取消任务                                                       |
| `GET /comments`                    | 按 content 分页查询评论                                        |
| `POST /hot`                        | 按关键词/话题/时间范围获取热点                                 |
| `POST /search`                     | 新闻搜索（旧 `/search` 保留；`GET /search/hot` 映射到 `/hot`） |
| `GET /hot/history`                 | 热点历史                                                       |
| `POST /exports`                    | 创建导出（xlsx/md/txt）                                        |
| `GET /exports/:id`                 | 导出进度                                                       |
| `GET /exports/:id/download`        | 下载产物                                                       |
| `GET /history`                     | 历史列表（平台/时间/关键词筛选）                               |
| `GET /history/:id`                 | 历史回放（只读快照，禁止重跑评价）                             |
| `GET /platforms/:platform/auth`    | 登录态状态（过期时间、是否可用）                               |
| `PUT /platforms/:platform/auth`    | 导入 Cookie / xsec_token（加密落库）                           |
| `DELETE /platforms/:platform/auth` | 清除登录态                                                     |
| `POST /uploads`                    | 图片上传（类型/尺寸/数量校验），返回临时文件 ID                |
| `GET /models`                      | 读取模型配置（Key 掩码）                                       |
| `PUT /models`                      | 更新模型配置，立即生效                                         |
| `POST /models/test`                | 连接与能力探测                                                 |
| `GET /graph/stats`                 | 图谱规模与启用状态                                             |
| `POST /agent/runs`                 | 创建 Agent 运行，返回 `{ runId, eventsUrl }`                   |
| `GET /agent/runs/:id/events`       | SSE 事件流（支持 `Last-Event-ID` 断线重连与心跳）              |
| `POST /agent/runs/:id/cancel`      | 取消运行                                                       |
| `POST /agent/runs/:id/retry`       | 重试运行                                                       |
| `GET /agent/sessions`              | 会话列表                                                       |
| `GET /agent/sessions/:id`          | 会话消息历史                                                   |

### 双入口一致性

```text
HTTP routes ──┐
              ├──> services（唯一实现）──> repositories
agent tools ──┘
```

- route 不写业务逻辑；tool 不直连 repository。
- 同一业务动作只有一个 service 方法。
- 验收：同一 URL 经 UI 与 Agent 得到相同 `content_id` 与评论集合哈希。

## 5. 任务系统

| 项       | 设计                                                                                  |
| -------- | ------------------------------------------------------------------------------------- |
| 执行     | 进程内 `job-runner`，并发上限默认 2                                                   |
| 状态     | `queued / running / completed / failed / cancelled / interrupted`                     |
| 进度     | `progress 0–100` + `cursor_json` 断点                                                 |
| 取消     | `AbortController`，采集与导出在批次边界检查                                           |
| 幂等     | `idempotency_key = sha256(type + platform + content_id + mode)`，重复提交返回已有任务 |
| 重启恢复 | 启动时把 `running` 改为 `interrupted`，允许用户 resume                                |
| 容量     | 单条内容 ≤ 5 万评论默认上限；导出 ≤ 25 万行                                           |

导出单独走 `worker_threads`：

- worker 内独立 better-sqlite3 连接，`PRAGMA query_only=1`。
- 每 500 行一个短事务，`setImmediate` 让出。
- 主线程不参与 25 万级循环；`/health` 只读内存状态。

## 6. 日志与可观测

- pino 结构化日志，字段：`requestId`、`runId`、`jobId`、`toolName`、`durationMs`、`errorCode`。
- 脱敏：Cookie、Authorization、API Key、完整评论正文一律不落日志。
- `/health` 返回：DB 可写、FTS 版本、LLM 配置是否完整、图谱是否启用、队列长度；**不做全表 count**。
- 慢查询阈值 100ms，超阈值记 warn（不含 SQL 参数值）。
- 事件循环延迟与内存占用仅在开发模式输出。

## 7. 配置

- `env` 为默认值来源，SQLite `settings` 可覆盖（设置页写入）。
- 优先级：SQLite settings > env > 内置默认。
- 读取模型配置时 Key 只返回掩码（如 `sk-****abcd`）。
- 配置文件 `.env` 不入库；`.env.example` 只列变量名。

## 8. 运行与部署

```bash
pnpm --filter @goodnews/server dev     # 开发
pnpm --filter @goodnews/server start   # 生产（托管 apps/web/dist）
```

- 默认 `127.0.0.1:18600`；`PORT` 可覆盖。
- **不提供 `HOST` 配置项**；若未来加入，只允许 `127.0.0.1` / `::1` / `localhost`，
  检测到 `0.0.0.0` 或其他地址时**拒绝启动并打印警告**。
- 数据目录：

```text
data/
  goodnews.db
  uploads/            # 图片临时文件，按天分目录，7 天清理
  exports/            # 导出产物，按需保留，默认 7 天
  browser-profiles/   # 仅 XHS 可选能力使用，gitignore
```

- 优雅退出：停止接收请求 → 取消运行中任务 → checkpoint WAL → 关闭 DB。
- 无 Docker、无反向代理、无 systemd 要求。

## 9. 阶段安排（后端视角）

| 阶段    | 范围                                                                       | 验收                                                                                                            |
| ------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Phase 1 | workspace、Fastify 空服务、配置、日志、错误处理、健康检查、lint/test/build | `pnpm dev` 可启动；`/health` 返回 DB 与版本；四类检查全绿                                                       |
| Phase 2 | migration、仓储、FTS5、评价引擎（要素计分 + 护栏）、模型配置、历史         | S1–S11 与 R1–R11 测试通过；`/factcheck` 兼容；配置掩码正确                                                      |
| Phase 3 | 三平台采集、任务队列、导出 worker、能力矩阵                                | **本地写入** 5 万条 ≤60s（网络采集时长按平台限速单独记录）；25 万导出期间 health p99 <200ms；三格式含来源与时间 |
| Phase 4 | Agent tool loop、事件协议、tool 白名单                                     | 8 类事件可流式；未知 block 降级；双入口同结果                                                                   |
| Phase 5 | 生产托管、依赖审计、Gitee 推送、最终验收                                   | `git ls-remote` 一致；无密钥入库；最终审查无 P0/P1                                                              |

## 10. 明确不做（避免返工）

- 认证、用户表、权限、邀请、审计日志（多用户语义）。
- 远程访问、公网绑定、HTTPS 证书管理。
- 微服务拆分、消息队列、缓存服务。
- 多进程/集群部署、容器编排。

## 11. 已知缺口与定稿时间点

以下项**不影响 Phase 1 骨架**，但必须在对应阶段动工前定稿：

| 项                                                                                                     | 影响阶段             | 现状                                         |
| ------------------------------------------------------------------------------------------------------ | -------------------- | -------------------------------------------- |
| SSE 8 类事件协议（事件名、data schema、顺序、心跳、`Last-Event-ID`、终止事件）                         | Phase 3 末 → Phase 4 | 待写独立章节                                 |
| 图片解码依赖（`file-type` magic bytes + `image-size` 尺寸上限）                                        | Phase 4（图片上传）  | 依赖未加                                     |
| `/capabilities` 模型能力 reason（`model_unavailable` / `not_configured`）                              | Phase 2              | 枚举待补                                     |
| 导出与历史回放只读 `snapshot_json`，禁止重跑评价                                                       | Phase 3              | 已写入路由说明，需测试固化                   |
| 安全响应头（CSP、`X-Content-Type-Options`、`Referrer-Policy`）                                         | Phase 1              | 待加插件                                     |
| `pnpm.onlyBuiltDependencies`（pnpm 12 内部显示为 `allowBuilds`；better-sqlite3 已列入 workspace 配置） | Phase 1              | 已配置，Phase 2 首次装 better-sqlite3 时验证 |
| 依赖分级复核（undici / exceljs 归核心，date-fns 可移除）                                               | Phase 1              | 见 notes 第 10 节                            |
| 图谱 single 谓词唯一性断言与 `has_nationality` 保持 single                                             | Phase 2              | 见 notes 9.5                                 |
| 空图不再触发 R4 封顶的行为变更说明                                                                     | Phase 2              | 见 notes 9.5                                 |
| 5 万条采集指标拆分为“网络吞吐”与“本地写入”                                                             | Phase 3              | 已改 DoD                                     |
