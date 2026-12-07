# 验证命令与实机检查结果

## 1. 全量静态与单元 / 构建校验（工作目录 `d:\goodnews\goodnews_ts`）

### `pnpm lint`
- 命令：`pnpm lint`
- 结果：退出码 `0`（0 errors，仅原有 `CollapsibleCard.vue` 与 `MarkdownBody.vue` 2 条警告）。
- 核对文件行数（均未超过 700 行上限）：
  - `apps/server/src/services/x-public/fxembed.ts`：403 行
  - `apps/server/src/services/x-public/third-party-search.ts`：237 行
  - `apps/server/src/services/x-public/search-api-config.ts`：172 行
  - `apps/server/src/services/x-bloggers/capture-public.ts`：167 行
  - `apps/server/src/services/x-bloggers/service.ts`：366 行
  - `apps/server/src/services/search/x-channel-fallback.ts`：349 行
  - `apps/server/src/services/search/channels.ts`：523 行
  - `apps/server/src/services/search/service.ts`：536 行
  - `apps/server/src/services/diagnosis/search-providers/llm-web-search.ts`：279 行
  - `apps/server/src/agent/local-web-tools.ts`：530 行
  - `apps/web/src/views/settings/components/XSearchApiCard.vue`：201 行
  - `apps/web/src/views/collect/components/XBloggerPanel.vue`：549 行
  - `apps/web/src/views/collect/components/GlobalHotAuthPopover.vue`：448 行

### `pnpm typecheck`
- 命令：`pnpm typecheck`
- 结果：退出码 `0`（`@goodnews/contracts`、`apps/web`、`apps/server` 含 `tsconfig.test.json` 全部通过）。

### `pnpm test`
- 命令：`pnpm test`（`vitest run`）
- 结果：退出码 `0`，**49 个测试文件 / 346 条用例全部通过**（含新增 `apps/server/tests/x-public.test.ts` 6 条用例）。

### `pnpm build`
- 命令：`pnpm build`（`pnpm -r build`）
- 结果：退出码 `0`（`@goodnews/contracts`、`apps/server`、`apps/web` Vite 213 modules 全部构建成功）。

---

## 2. 本机服务实测（`http://127.0.0.1:18610`，未写入测试脏数据）

1. **`GET /api/v1/x-search-config`**
   - 返回：`{"provider":"none","hasApiKey":false,"apiKeyMasked":null,"allowLocalCookieFallback":false,"updatedAt":null}`
2. **`POST /api/v1/x-search-config/test`**
   - 返回：`{"ok":true,"provider":"none","sampleCount":16,"message":"无号默认链路连通：FxEmbed v2 已返回 @OpenAI 最新 16 条推文"}`
3. **重点博主免登录抓源（`POST /api/v1/x/bloggers/capture/stream`）**
   - 入参：`{"mode":"tracked","handles":["zhuxufng154415"],"timeRange":"30d","useLlm":false}`
   - 结果：`batch_done`（`accountHandle: "免登录·FxEmbed"`, `status: "ok"`, `count: 18`），最终返回 `fetchedCount: 18`、`newCount: 2`、`usedAccounts: ["FxEmbed(免登录)"]`、`warnings: []`；全程未登录 X 账号、未拉起浏览器。
4. **全网搜无号降级与本地网关排队限流（`POST /api/v1/search`）**
   - 入参：`{"query":"Gemini student free","scope":"all","timeRange":"30d","channels":["x","web","reddit","hn"],"useLlm":false}`
   - 结果：耗时 `45.8s`，`xStatus: "ok"`，`warningsCount: 0`：
     - `x`: `status=ok`, `count=8`（`无号模式 · 命中关注博主库`）
     - `reddit`: `status=failed`, `count=0`（`Reddit 直连受限 (403)，暂无相关帖`——未再触发上一阶段并发抢网关导致的「联网补搜超时」）
     - `web`: `status=ok`, `count=8`
     - `hn`: `status=ok`, `count=2`
