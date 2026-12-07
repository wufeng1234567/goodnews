# Phase 90 代码变更与排错记录

## 1. 合约与付费 API 清理
- 删除 `goodnews_ts/apps/server/src/services/x-public/third-party-search.ts`。
- 修改 [x-search-config.ts](file:///d:/goodnews/goodnews_ts/packages/contracts/src/x-search-config.ts) 与 [x-accounts.ts](file:///d:/goodnews/goodnews_ts/packages/contracts/src/x-accounts.ts)：移除 `provider`/`apiKey` 字段，改为 `mode: 'zero_login'` + `allowLocalCookieFallback`，账户健康枚举新增 `'suspended'` 与 `summary.suspended`。
- 修改 [search-api-config.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-public/search-api-config.ts)、[x-search-config.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/api/routes/x-search-config.ts)、[fxembed.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-public/fxembed.ts)（增加 3 次尝试与 700ms/1400ms 退避）及 [capture-public.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/capture-public.ts)（并发 2、300ms 节流）。

## 2. X 检索多样性、网页补搜与时间窗保留
- 修改 [x-channel-fallback.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/x-channel-fallback.ts)：本地单博主上限 `MAX_LOCAL_PER_AUTHOR = 3`、总量 `MAX_LOCAL_TOTAL = 8`；命中不足 4 条或不同博主 `< 2` 时先查 `site:x.com/status <terms>`，命中不足 2 条再降级 `site:x.com <shortTerms>`；过滤 `-filter:...` 查询词并提取 `x.com` / `twitter.com` 作者。
- 修改 [llm-web-search.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/diagnosis/search-providers/llm-web-search.ts)：`hostMatches` 支持 `x.com` 与 `twitter.com` 互通匹配。
- 修改 [channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/channels.ts) 与 [service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/service.ts)：新增 `filterXItemsWithDiversityFallback` 并按实际保留结果更新 X 通道统计文案。

## 3. 免登录重点博主预设库
- 新增 [presets.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/presets.ts)（16 位实测免登录可达账号）并在 [service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/service.ts)、[x-bloggers.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/api/routes/x-bloggers.ts) 及 [app.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/app.ts) 暴露 `GET /x/bloggers/presets` 与 `POST /x/bloggers/presets/import`，仅在非测试库自动播种。
- 注意保留 [store.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/store.ts) 原状以保持既有测试兼容与文件行数不越界。

## 4. 账号冻结检测与数据库 v20
- 新增 [migrations-v20.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/infra/db/migrations-v20.ts) 并在 [migrations.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/infra/db/migrations.ts) 注册，重建 `x_accounts` 表允许 `health_status = 'suspended'`。
- 新增 [x-suspension.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/credentials/x-suspension.ts)（涵盖 URL/API 载荷/DOM 横幅检测以及 `probeFxEmbedHandleSuspended` 公开档案冻结探测），在 [x-accounts.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/credentials/x-accounts.ts)、[x-identity.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/credentials/x-identity.ts)、[x-scheduler.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/credentials/x-scheduler.ts)、[x-capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/hot/x-capture.ts)、[capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/capture.ts) 与 [capture-following.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/capture-following.ts) 全链路识别 `suspended` 并跳过调度、给出中文冻结诊断。

## 5. 前端设置、账户状态与博主弹窗
- 精简 [x-search-config.ts](file:///d:/goodnews/goodnews_ts/apps/web/src/api/x-search-config.ts) 与 [XSearchApiCard.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/settings/components/XSearchApiCard.vue) 为纯零成本免登录说明与可选本地 Cookie 兜底开关。
- 更新 [x-accounts.ts](file:///d:/goodnews/goodnews_ts/apps/web/src/api/x-accounts.ts)、[useXAccounts.ts](file:///d:/goodnews/goodnews_ts/apps/web/src/composables/useXAccounts.ts)、[XAccountManager.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/settings/components/XAccountManager.vue)、[x-account-manager.css](file:///d:/goodnews/goodnews_ts/apps/web/src/views/settings/components/x-account-manager.css) 与 [GlobalHotAuthPopover.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/components/GlobalHotAuthPopover.vue)：补充红色 `已冻结` 状态徽章与摘要计数，隐藏冻结账号的误导性「搜索受限」标签。
- 更新 [x-bloggers.ts](file:///d:/goodnews/goodnews_ts/apps/web/src/api/x-bloggers.ts)、[useXBloggers.ts](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/composables/useXBloggers.ts)、[XBloggerPanel.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/components/XBloggerPanel.vue) 及 [XBloggerManagerModal.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/components/XBloggerManagerModal.vue)：「关注博主管理」新增「免登录推荐」页签，并修复删除追踪博主后的响应式状态回退。

## 6. 踩坑与修复
1. `proxyFetch` 返回 `undici.Response`，与标准全局 `typeof fetch` 类型不兼容 -> 定义轻量化接口 `FxEmbedProbeFetch`（仅依赖 `.json()`）消除跨版本 `Response` 冲突。
2. 实机账号虽已被冻结，但在登录态 GraphQL 页面仍可进入 `/home` -> 改用 `api.fxtwitter.com/<handle>` 在 `User is suspended` 响应上精确判定，同时保留活跃账号与不存在账号的零误判边界。
3. PowerShell 5.1 默认发送 `Invoke-RestMethod` JSON 易带字符集问题 -> 验证脚本改用 Node 22 原生 `fetch` UTF-8 提交中文检索词。
