# 代码变更与排错记录（Phase 104）

## 改动文件清单
1. **契约层 (`@goodnews/contracts`)**
   - `packages/contracts/src/intel.ts`：新增 `readSourceInputSchema`、`ReadSourceKind`、`ReadSourceComment`、`ReadSourceMetrics`、`ReadSourceResult`。
2. **后端高信噪社区源与热榜 (`@goodnews/server`)**
   - `apps/server/src/services/search/community-sources.ts`（新增）：实现 `parseV2exTopicsPayload`、`parseTelegramChannelHtml`、`fetchV2exTopics`、`fetchNodeSeekEntries`、`fetchTelegramChannelEntries`（支持指定 `postId` 锚定）、`searchDirectZhCommunities`（并将 V2EX `推广/交易/二手/水深火热` 节点自动标记 `isAdOrReseller: true`）。
   - `apps/server/src/services/search/channels.ts`：`runZhGuidesChannel` 并行调用 `searchDirectZhCommunities` 并将一手社区帖子优先写入结果集。
   - `apps/server/src/services/search/web-channels.ts`：`runRedditChannel` 在直连与网关补搜失败后补充免 Key `htmlEnginesProvider.search('site:reddit.com ...')` 兜底。
   - `apps/server/src/services/hot/triage/types.ts`：`RawGlobalCandidate['platform']` 扩展支持 `'v2ex' | 'nodeseek' | 'telegram'`。
   - `apps/server/src/services/hot/global-feeds.ts`：`GLOBAL_SEED_SOURCES` 新增 `src-v2ex-hot` 与 `src-nodeseek-rss`（共 16 个），`fetchPublicGlobalSource` 新增 V2EX JSON、Telegram `t.me/s/` HTML 与 NodeSeek RSS 解析分支。
   - `apps/server/src/services/hot/triage/layer2-score.ts` 与 `lexicon.ts`：为 `v2ex` / `nodeseek` / `telegram` 补充热度计算与 `SOURCE_BONUS_BY_ID`。
3. **后端通用深读服务 (`@goodnews/server`)**
   - `apps/server/src/services/intel/source-reader.ts`（新增）：实现 `detectSourceRoute`、`parseHnAlgoliaItemPayload`、`parseV2exTopicDetailPayload`、`readSourceUrl`（自动分流 X / HN / GitHub Repo & Issue / V2EX / Telegram / 任意网页 + SSRF 拦截 + 日期回退推断）。
   - `apps/server/src/api/routes/intel.ts`：注册 `POST /api/v1/intel/read-source`，并复用 `feedbackService.syncTweetMetrics` 回写 X 推文互动数。
4. **MCP 静默拉起、新工具与文档同步 (`@goodnews/mcp` & 插件配置)**
   - `apps/mcp/src/client.ts`：实现 `trySilentAutoStart()`（`windowsHide: true`, `stdio: 'ignore'`, `detached: true`, `unref()`，并发去重，`NODE_ENV !== 'test'` 与 `GOODNEWS_AUTO_START !== 'false'` 护栏）及断连单次自动重连。
   - `apps/mcp/src/formatters.ts`：`GLOBAL_PLATFORM_LABELS` 新增 `v2ex` / `nodeseek` / `telegram`。
   - `apps/mcp/src/tools.ts`：注册第 11 个 MCP 工具 `goodnews_read_source`，统一输出 `serverTime`、`publishedDate`、`publishedTime`、`sourceCitation` 与带精确日期的评论数组。
   - `apps/mcp/src/prompts.ts`、`apps/mcp/skill/SKILL.md`、`C:\Users\liu\.gemini\config\plugins\goodnews\skills\goodnews-intel\SKILL.md`、`C:\Users\liu\.dsh\skills\goodnews-intel\SKILL.md`、`C:\Users\liu\.gemini\config\plugins\goodnews\rules\AGENTS.md`：同步引导优先调用 `goodnews_read_source` 及新接入社区源。
5. **单元测试**
   - `apps/server/tests/source-reader.test.ts`（新增）：覆盖 V2EX/Telegram 解析、全平台路由识别、HN/V2EX 详情解析、种子源注册与 SSRF 400 拦截。
   - `apps/mcp/tests/mcp-server.test.ts`：更新为 11 个工具断言并新增 `goodnews_read_source` 格式化测试。
   - `apps/server/tests/global-triage.test.ts`：同步更新全局热榜种子源清单断言（14 -> 16）。

## 踩坑与修复
1. **TypeScript 严格类型报错**：
   - `parseXTweetUrl` 返回的 `handle` 类型为 `string | null`（如 `x.com/i/status/...`），将 `SourceRoute` 中 `x` 分支的 `handle` 改为 `string | null` 并做空值兜底。
   - `linkedom` 的 `document.querySelectorAll` 返回值在严格模式下 `Array.from(...)` 推导为 `unknown[]`，参照 `local-web-tools.ts` 显式标注 `Iterable<ParsedElement>` 解决。
2. **实测发现 V2EX 推广帖噪声**：
   - live 搜索 `Claude AI` 时 `V2EX · 推广` 节点出现了中转站推广帖；在 `community-sources.ts` 增加 `/推广|交易|二手|水深火热/.test(entry.sourceName)` 自动标记 `isAdOrReseller: true`，重测确认 3 条推广帖全部被准确隔离，同时保留 3 条真实技术排坑帖。
