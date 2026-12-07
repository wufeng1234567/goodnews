# Phase 92 - 工程实现、文件清单与排错记录

## 1. 代码变更清单

### A. 共享契约（`@goodnews/contracts`）
- 新建 [intel.ts](file:///d:/goodnews/goodnews_ts/packages/contracts/src/intel.ts)（103 行）：定义 `IntelLink`、`IntelReadXTweetRequest/Response`、`IntelDiagnosticsResponse`、`IntelFeedbackStatus`、`IntelFeedbackRecord`、`IntelFeedbackCreateRequest`、`IntelFeedbackUpdateRequest`、`IntelFeedbackListResponse`。
- 修改 [index.ts](file:///d:/goodnews/goodnews_ts/packages/contracts/src/index.ts)：导出 `./intel.js`。

### B. 服务端 DB v21 + 诊断与自迭代 API（`apps/server`）
- 新建 [migrations-v21.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/infra/db/migrations-v21.ts)（26 行）：新增 `intel_feedback` 表与索引（`idx_intel_feedback_status_created`）。
- 修改 [migrations.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/infra/db/migrations.ts)：注册 `...v21Migrations`。
- 新建 [feedback-service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/intel/feedback-service.ts)（258 行）：实现 `IntelFeedbackService`，提供 `create`、`list`、`update` 及严格脱敏的 `getDiagnostics()`（仅输出聚合指标、channel 错误率和安全配置开关，绝不返回个人 handle/email/cookie）。
- 新建 [intel.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/api/routes/intel.ts)（86 行）：挂载 5 个接口：
  - `POST /api/v1/intel/read-x-tweet`（免登录调用公开 FxEmbed 读取单条推文详情与评论上下文）
  - `GET /api/v1/intel/diagnostics`
  - `GET /api/v1/intel/feedback`
  - `POST /api/v1/intel/feedback`
  - `PATCH /api/v1/intel/feedback/:id`
- 修改 [app.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/app.ts)：将 `IntelFeedbackService` 注入 `registerIntelRoutes`。
- 新建 [intel-feedback.test.ts](file:///d:/goodnews/goodnews_ts/apps/server/tests/intel-feedback.test.ts)（132 行）：覆盖 v21 迁移、反馈 CRUD、脱敏诊断防泄露断言、非法推文 URL 400 校验。

### C. MCP Server 独立工作区包（`@goodnews/mcp` / `apps/mcp`）
- 新建 [package.json](file:///d:/goodnews/goodnews_ts/apps/mcp/package.json)（17 行）与 [tsconfig.json](file:///d:/goodnews/goodnews_ts/apps/mcp/tsconfig.json)（9 行）：引入 `@modelcontextprotocol/sdk@1.32.2`、`zod@^3.24.1`、`@goodnews/contracts`。
- 新建 [client.ts](file:///d:/goodnews/goodnews_ts/apps/mcp/src/client.ts)（163 行）：`GoodNewsHttpClient`，支持环境变量 `GOODNEWS_API_URL` 及 `18610`/`18600` 自动探测、本地 Origin 请求头与 SSE 流解析（用于兼容流式搜索端点）。
- 新建 [formatters.ts](file:///d:/goodnews/goodnews_ts/apps/mcp/src/formatters.ts)（103 行）：2 层渐进披露紧凑格式化器（严格截断正文/列表长度，避免撑爆宿主上下文）。
- 新建 [tools.ts](file:///d:/goodnews/goodnews_ts/apps/mcp/src/tools.ts)（433 行）：注册 **10 个 MCP 工具**：
  1. `goodnews_search`（强制 `useLlm: false`）
  2. `goodnews_x_posts`
  3. `goodnews_x_refresh`
  4. `goodnews_read_x_tweet`
  5. `goodnews_hot_feeds`
  6. `goodnews_inspect_topic`
  7. `goodnews_manage_sources`
  8. `goodnews_diagnostics`
  9. `goodnews_log_feedback`
  10. `goodnews_list_feedback`
- 新建 [prompts.ts](file:///d:/goodnews/goodnews_ts/apps/mcp/src/prompts.ts)（122 行）：注册 **5 个分析与自迭代 Prompt 模板**：`analyze_deals_and_risks`、`fact_check_claim`、`product_reputation_audit`、`daily_intel_briefing`、`self_iterate_goodnews`。
- 新建 [server.ts](file:///d:/goodnews/goodnews_ts/apps/mcp/src/server.ts)（14 行）与 [index.ts](file:///d:/goodnews/goodnews_ts/apps/mcp/src/index.ts)（24 行）：StdioServerTransport 入口（构建产物 `apps/mcp/dist/index.js`），严禁 `console.log` 污染 stdout，仅通过 `console.error` 输出诊断日志。
- 新建 [SKILL.md](file:///d:/goodnews/goodnews_ts/apps/mcp/skill/SKILL.md)（20 行）与 [mcp-server.test.ts](file:///d:/goodnews/goodnews_ts/apps/mcp/tests/mcp-server.test.ts)（248 行）。

### D. 双宿主注册配置
- **Antigravity**：
  - `C:\Users\liu\.gemini\config\mcp_config.json`（追加 `goodnews` stdio server）
  - `C:\Users\liu\.gemini\config\plugins\goodnews\plugin.json`、`rules/AGENTS.md`、`skills/goodnews-intel/SKILL.md`
- **DeepSeek Harness (`dsh`)**：
  - `C:\Users\liu\.dsh\cordis.patch.yml`（追加 `id: mcp-goodnews`）
  - `C:\Users\liu\.dsh\skills\goodnews-intel\SKILL.md`

## 2. 踩坑与修复记录

1. **`WebpageLink` 未从 `@goodnews/contracts` 导出（`TS2305`）**
   - 现象：初版 `packages/contracts/src/intel.ts` 尝试从 `./evaluation.js` 引入 `WebpageLink`，构建报错 `TS2305`。
   - 根因：`WebpageLink` 仅在 `apps/server/src/agent/local-web-tools.ts` 局部定义。
   - 修复：在 `packages/contracts/src/intel.ts` 直接导出通用结构 `IntelLink = { text: string; url: string }` 并重编 `@goodnews/contracts`。

2. **`KeywordSearchChannelStat['status']` 联合类型收敛告警（`TS2367`）**
   - 现象：`feedback-service.ts` 判断 `stat.status === 'failed' || stat.status === 'auth_required'` 时 `tsc` 报错 `TS2367`。
   - 根因：`KeywordSearchChannelStat['status']` 定义为 `'ok' | 'empty' | 'failed' | 'skipped'`，无 `'auth_required'` 成员。
   - 修复：收敛为 `if (stat.status === 'failed')` 后，`pnpm typecheck` 四包全过。

3. **pnpm 严格依赖隔离导致根目录运行 Stdio E2E 报 `ERR_MODULE_NOT_FOUND`**
   - 现象：在仓库根目录下直接用脚本 `import '@modelcontextprotocol/sdk/client/index.js'` 会失败。
   - 根因：该依赖安装在 `apps/mcp/node_modules` 下。
   - 修复：将 Stdio E2E 测试脚本的工作目录切换到 `d:\goodnews\goodnews_ts\apps\mcp` 后一次通过。

4. **`dsh --profile desktop --dump-config` 退出码 1**
   - 现象：`dsh --profile desktop --dump-config` 提示 `profile "desktop" is managed exclusively by the Electron application`。
   - 处理：这是 `dsh` 设计约束；改用 `headless` 与 `web` profile 校验 `cordis.patch.yml`，两者均返回 exit 0 且解析到 `mcp-goodnews`。
