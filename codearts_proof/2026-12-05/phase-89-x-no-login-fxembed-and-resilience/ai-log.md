# AI 交互与方案落地摘要

## 核心方案：彻底脱离个人 X 账号防封号改造

结合 Phase 87/88 调研（GitHub 开源生态与商业只读 X API），为解决个人 X 账号跑 `SearchTimeline` 触发风控冻结、公共 Nitter 停服、通用网页并发阻塞等问题，本次实施了三层零封号改造：

1. **零登录公开镜像链路（\$0 · 0 封号）**：
   - 新增 [fxembed.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-public/fxembed.ts)：实现 FxEmbed v2（`api.fxtwitter.com/2`）博主近期推文抓取（支持一次瞬态 404/5xx 重试、识别原创/引用/转推/回复与 X Article 长文）、单帖全文 + 评论串抓取，并以 `api.vxtwitter.com` 与官方 `cdn.syndication.twimg.com` 作为镜像兜底。
   - 接入 [local-web-tools.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/agent/local-web-tools.ts)：`readWebpageContent` 识别 `x.com` / `twitter.com` 单帖链接后优先通过免登录公开镜像提取完整推文正文、引用与精选回复，使「AI 鉴定」与「智能对话」读推文告别 JS 登录空壳。
2. **「关注博主」去账号化**：
   - 新增 [capture-public.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/capture-public.ts)（并发上限 3），改造 [service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-bloggers/service.ts) 中的 `tracked` 重点博主模式：默认优先免登录拉取 FxEmbed，失败时若已配第三方只读 X API 则自动补抓；仅当显式开启本地 Cookie 兜底且无号结果为空时才回退账号池。
3. **可选免封号 X 搜索 API + 全网搜无号三层容灾 + 本地网关排队**：
   - 新增契约 [x-search-config.ts](file:///d:/goodnews/goodnews_ts/packages/contracts/src/x-search-config.ts)、第三方适配器 [third-party-search.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-public/third-party-search.ts)（支持 `TwitterAPI.io` 与 `SocialData.tools`）、加密配置服务 [search-api-config.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/x-public/search-api-config.ts) 及接口 [x-search-config.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/api/routes/x-search-config.ts)。
   - 新增无号降级管道 [x-channel-fallback.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/x-channel-fallback.ts) 并改造 [channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/channels.ts) / [service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/service.ts)：X 通道按「第三方只读 API -> 本地重点博主库匹配 -> `site:x.com` 网页补搜」执行，默认绝不触碰本地 X Cookie。
   - 改造 [llm-web-search.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/diagnosis/search-providers/llm-web-search.ts) 与 [web-channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/web-channels.ts)：对回环地址网关（如 `127.0.0.1:3425`）按 `baseUrl` 建立 FIFO 排队限流（并发 1），超时在拿到执行槽位后再开始计时，解决 `web`、`reddit` 与 `x` 网页补搜并发争抢导致的超时饥饿。
4. **前端入口降权与配置面板**：
   - 新增 [x-search-config.ts](file:///d:/goodnews/goodnews_ts/apps/web/src/api/x-search-config.ts) 与设置页卡片 [XSearchApiCard.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/settings/components/XSearchApiCard.vue)（挂入 [index.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/settings/index.vue)）；解除 [XBloggerPanel.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/components/XBloggerPanel.vue) 中「重点博主」未登录 X 时无法点击「开始抓取」的限制；调整 [GlobalHotAuthPopover.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/components/GlobalHotAuthPopover.vue) 与 [XAccountManager.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/settings/components/XAccountManager.vue) 为可选风险项。
