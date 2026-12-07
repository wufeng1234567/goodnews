# 调研过程与发现记录

## 改动说明

- 本次为只读调研任务，**未修改任何业务代码、配置文件或未提交改动（保留 `phase-64` / `phase-65` / `phase-66` 现场）**。
- 按仓库 `AGENTS.md` 规范，仅新增 `codearts_proof/2026-12-04/phase-67-project-overview-survey/` 下 4 个证明文档。

## 关键核查发现

1. **数据库 Schema 演进（`apps/server/src/infra/db/migrations.ts`）**：
   - 目前共 12 个版本（`v1`–`v12`）：
     - `v1`：核心业务表（`evaluations`、`evaluation_dimensions`、`claims`、`evidence`、`contents`、`comments`、`hot_items`、`exports`、`jobs`、`settings`、`platform_credentials`、`agent_sessions`、`agent_runs`）、图谱表及 `contents_fts` / `comments_fts`（FTS5 trigram）。
     - `v2`–`v7`：`agent_runs.input_text`、信息分析表族（`diagnoses`、`diagnosis_*`、`search_cache`）、`agent_messages`、`session_files`、`diagnosis_snapshots`。
     - `v8`–`v12`：多源采集表（`sources`、`raw_items`、`documents`）、去重状态列、移除失效 `src-36kr` 源、将微博热搜跳转迁移至免登录移动版站内搜索（`m.weibo.cn`）。
2. **安全边界（`apps/server/src/plugins/security.ts` & `services/credentials/crypto.ts`）**：
   - 请求钩子校验 `Host` 仅允许 `127.0.0.1` / `localhost` / `::1`；写请求强制校验 `Origin` 本地白名单与 `Sec-Fetch-Site`。
   - 凭据与 API Key 采用 AES-256-GCM 加密，密钥存放在 `DATA_DIR/.secret-key`（0o600），接口层统一通过 `maskSecret` 掩码返回。
3. **ESLint 扫描性能排查（`eslint.config.js`）**：
   - `pnpm lint`（`eslint .`）耗时显著增加的原因：第 12 行仅忽略了 `'data/**'`，而开发模式 `start-dev.bat` 使用 `DATA_DIR=data-dev`，在 `apps/server/data-dev/browser-profiles/` 下积累了大量 Chrome/Edge 缓存文件；用路径限定 `eslint apps/server/src ...` 执行极快。
4. **双入口一致性验证**：
   - `@goodnews/server` 注册了 14 个 API 路由模块（前缀 `/api/v1`），Agent 工具层（`agent/tools.ts`）与 HTTP 路由共用 `CommentService`、`HotService`、`ExportService`、`DiagnosisService`、`ModelConfigService` 与 `EvaluationRepository` / `ContentRepository`。
