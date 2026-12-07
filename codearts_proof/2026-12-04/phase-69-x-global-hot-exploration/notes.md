# 开发与排错笔记（Phase 69：X 热点捕获与外网时政/AI 筛选系统）

## 一、核心变更文件清单

### 1. 网络代理、并发锁与数据库
- `apps/server/src/infra/net/proxy.ts`：30s TTL 代理配置解析（环境变量 > Windows 注册表 `Internet Settings`），`undici.ProxyAgent` 单例连接池，支持 `auto`（国内平台直连，外网走代理）与 `force` 两种模式，提供脱敏 `getProxyStatus`。
- `apps/server/src/infra/net/profile-lock.ts`：按浏览器 profile key 串行互斥锁（`withProfileLock` / `isProfileBusy`），避免捕获与登录抢占同一 Chrome 上下文。
- `apps/server/src/infra/db/migrations.ts`：新增 Migration v13（`x_auth_and_global_hot`），为 `platform_credentials` 扩展 `auto_auth_encrypted` 列，并建表 `global_hot_sources`、`global_hot_items` 及索引。

### 2. X 自动登录、人工接管与 GraphQL 捕获
- `apps/server/src/services/credentials/platform-credentials.ts`：扩展支持 `'x'` 平台、`auth_token + ct0` 校验、`saveAutoAuth` / `clearAutoAuth` / `resolveAutoAuth`（支持加密库与 `.env` 兜底）及脱敏摘要。
- `apps/server/src/services/credentials/x-cdp.ts`：持久化 Chrome CDP 端口 `18630` 复用/启动与 X Cookie 提取校验。
- `apps/server/src/services/credentials/x-login.ts`：适配 X Jellyfish Web 登录状态机（邮箱、密码、6 位通行密钥/PIN 与人机挑战检测）。
- `apps/server/src/services/credentials/login-service.ts` & `apps/server/src/api/routes/platforms.ts`：新增 `needs_human` 状态、`humanReason`、`hasActiveTask`、`resume()`，以及 `PUT/DELETE /platforms/:platform/auto-auth`、`POST /platforms/login/:loginId/resume`。
- `apps/server/src/services/hot/x-parser.ts` & `apps/server/src/services/hot/x-capture.ts`：X Explore / Trending / Search GraphQL 节点解析与单临时标签页 CDP 拦截捕获，捕获后自动回写有效 X Cookie 至加密凭证库。

### 3. 外网公开源与三层信息筛选漏斗
- `apps/server/src/services/ingest/rss.ts`：使用 `fast-xml-parser` 重构解析器，统一兼容 RSS 2.0、Atom 1.0（含多 `<link rel="alternate">`）与 RDF/RSS 1.0。
- `apps/server/src/services/hot/global-feeds.ts`：内置 10 个种子源（4 X + 6 金选公开源）及 `proxyFetch` 拉取适配（对 The Guardian 等外媒使用诚实 `goodnews-rss-reader/1.0` UA）。
- `apps/server/src/services/hot/triage/{types,lexicon,layer1-clean,layer2-score,layer3-flash,pipeline}.ts`：
  - **第一层（清洗/硬过滤/跨源去重）**：URL 追踪参数剥离、`twitter.com -> x.com` 统一、推广/空值语言（`lang=zxx`）/体育频道/币圈空投/引流抽奖/NSFW 色情低俗硬过滤、`titleKey` + 词元 Jaccard 跨源合并并记录 `alsoReportedBy`。
  - **第二层（白盒加权评分）**：基于领域词典（AI/Tech/Politics + 体育娱乐币圈消歧扣分）、对数互动热度、`96h` 新鲜度窗口与权威源加权输出 `0-100` 可解释 `scoreBreakdown` 与 `matchedTags`。
  - **第三层（Flash 批量语义复筛）**：12 小时 `content_hash` 缓存复用；Top 32 按 16 条分批调用 Flash 模型核实、重分类并生成 25-45 字客观中文速览；批失败时自动对半拆批（8 条）重跑，仍失败则平滑降级为 `rule_only`。

### 4. 服务编排、Agent 工具与前端双入口
- `apps/server/src/services/hot/{global-service.ts,global-tool.ts}`、`apps/server/src/api/routes/global-hot.ts`、`apps/server/src/app.ts`
- `apps/server/src/agent/{planner.ts,tools.ts,runtime.ts}`、`apps/server/src/services/llm/prompts/agent.ts`、`apps/server/src/services/wiki/service.ts`
- `apps/web/src/api/{global-hot.ts,resources.ts}`
- `apps/web/src/views/settings/{composables/usePlatformCreds.ts,components/XAutoAuthForm.vue,components/PlatformAuthCard.vue}`
- `apps/web/src/views/collect/{composables/useGlobalHot.ts,components/GlobalHotPanel.vue,index.vue}`
- `apps/web/src/views/chat/components/{HotListBlock.vue,BlockRenderer.vue}`

### 5. 测试与配置模板
- `apps/server/tests/{proxy.test.ts,x-parser.test.ts,platforms.test.ts,global-triage.test.ts,ingest.test.ts}` & `apps/server/tests/__snapshots__/prompts.test.ts.snap`
- `.env.example`（补充空键注释）

## 二、踩坑与修复记录

1. **X Jellyfish 登录页面双坑**：登录页会预渲染带 `inert` 属性的隐藏密码框，且提交邮箱后默认跳转无密码的邮箱 OTP 校验页；必须在填写前过滤 `:not([inert])` 并主动点击精确匹配的“使用密码 / Use password”切换按钮，同时避免误点“使用手机继续”。
2. **X GraphQL 作者字段变化**：部分推文作者用户名位于 `core.user_results.result.core.screen_name` 而非传统 `.legacy.screen_name`，已在 `x-parser.ts` 兼容双路径，并显式过滤 `Promoted by` / `src=promoted_trend_click`。
3. **The Guardian RSS UA 拦截**：使用伪造桌面 Chrome UA 请求 The Guardian RSS 会返回 HTTP 403，改用诚实 RSS UA（`goodnews-rss-reader/1.0`）后稳定 200 返回（~0.66s）。
4. **`agent/runtime.ts` 拆分规划器遗漏**：抽离 `planner.ts` 时曾误删同区域的 `apiError` 与 `serializeEvents`，发现类型检查报错后立即补回。
5. **系统提示词约束**：`prompts.test.ts` 严格校验 `services/llm/prompts/*.ts` 不含非 ASCII 中文字符及需更新快照；新增 `fetch_global_hot` 英文指令并完成快照刷新。
6. **实测发现的双层筛选漏洞与修复**：
   - 第 1 轮联调出现带 `ChatGPT` 词的中文色情引流推文，并导致 Batch 0 整批失败；在 `layer1-clean.ts` 新增 `NSFW_SPAM_RE` 硬拦截规则；
   - 第 2 轮联调定位到第 0 批英文标题内含双引号 `"` 导致 Flash 输出 JSON 未转义而整批解析失败；通过输入替换 `"` -> `'`、提示词规范与半批拆分重试（`runBatchWithSplitRetry`）彻底解决。
