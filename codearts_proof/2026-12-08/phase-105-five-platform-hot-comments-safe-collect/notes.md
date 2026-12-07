# Phase 105 代码变更与排障笔记

## 1. 关键架构与文件清单

### 共享契约与 URL 解析层
- [social-collect.ts](file:///d:/goodnews/goodnews_ts/packages/contracts/src/social-collect.ts) / [intel.ts](file:///d:/goodnews/goodnews_ts/packages/contracts/src/intel.ts)：新增 `socialCollectPlatformSchema`（五大平台）、`ecommerceCollectModeSchema`（`safe_probe | guarded_comments`）、`reviewFilterSchema`（`all_hot | negative | append | with_media`）、`append_reversal` 交锋类型。
- [types.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/types.ts) / [url.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/url.ts)：扩展支持 `taobao.com`、`tmall.com`、`tmall.hk`、`tb.cn`、`jd.com`、`jd.hk`、`3.cn`、`jingxi.com` 短链与 HTML 内嵌 JS 重定向，新增 `isDeadEcommerceUrl()` 拦截 `bk.taobao.com/404.html`。

### 五大平台采集器与防风控保护
- 淘宝/天猫：[taobao.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/taobao.ts) + [taobao-browser.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/taobao-browser.ts)
- 京东：[jd.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/jd.ts) + [jd-browser.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/jd-browser.ts)
- B站 / 抖音 / 小红书：[bilibili.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/bilibili.ts)、[douyin.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/douyin.ts)、[douyin-browser.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/douyin-browser.ts)、[xiaohongshu.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/xiaohongshu.ts)、[xiaohongshu-dom.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/xiaohongshu-dom.ts)、[xiaohongshu-public.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/xiaohongshu-public.ts)
- 能力矩阵与编排：[capabilities.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/capabilities.ts)、[index.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/collectors/index.ts)、[service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/comments/service.ts)、[comments.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/api/routes/comments.ts)

### 零风控结构化 JSON 解析、追评反转与隔离登录
- [structured-paste.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/comments/structured-paste.ts) + [insights.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/comments/insights.ts) + [thread-insights.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/comments/thread-insights.ts)
- [platform-credentials.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/credentials/platform-credentials.ts) + [login-service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/credentials/login-service.ts) + [bilibili-channel.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/bilibili-channel.ts)

### 前端界面、MCP 与 Skill
- 新建 [PlatformSafetyStrip.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/components/PlatformSafetyStrip.vue)，同步升级 [SocialTargetCollectPanel.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/components/SocialTargetCollectPanel.vue)、[LinkCollectResult.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/components/LinkCollectResult.vue)、[ReviewTextImportPanel.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/collect/components/ReviewTextImportPanel.vue)、[CommentThreadInsightsSection.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/components/CommentThreadInsightsSection.vue)、[PlatformAuthCard.vue](file:///d:/goodnews/goodnews_ts/apps/web/src/views/settings/components/PlatformAuthCard.vue) 与 MCP [tools-social.ts](file:///d:/goodnews/goodnews_ts/apps/mcp/src/tools-social.ts)。

## 2. 踩坑与修复记录

1. **ESLint `max-lines: 700` 硬限制**：`douyin.ts`、`xiaohongshu.ts`、`insights.ts`、`SocialTargetCollectPanel.vue` 原接近 700 行，通过拆出 `douyin-browser.ts`、`xiaohongshu-dom.ts`、`structured-paste.ts`、`PlatformSafetyStrip.vue`，全部改动文件控制在 572 行以内。
2. **纯文本追评父子关系断裂**：原 `insights.ts` 遇到 `15天后追评：` 只剥离前缀且未设置 `isReply` 与 `parentId`，导致追评无法参与 `threadDebates` 交锋分析；现保留 `[追评]` 标记并在存在前序父评时绑定 `parentId`，同时在 `thread-insights.ts` 中新增 `append_reversal`（首评好评→追评翻车）。
3. **无 Cookie `safe_probe` 防误锁**：淘宝/京东在无 Cookie 且默认 `safe_probe` 下若被匿名限流，不应锁死 6h/2h 冷却槽位，而是返还清晰引导警告（`taobao_auth_or_paste_required` / `jd_auth_or_paste_required`）；仅当携带 Cookie 或开启受限抓包模式真撞到 `RGV587`/`x5sec`/`risk_handler` 时触发冷却保护。
4. **实测入口路径确认**：`apps/server/package.json` 编译产出口为 `dist/main.js`（非 `dist/index.js`），18619 临时实测修正后一次性通过。
