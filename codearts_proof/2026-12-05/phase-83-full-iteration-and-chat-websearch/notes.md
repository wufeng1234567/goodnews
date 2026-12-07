# Phase 83 工程实施笔记

- 开始时间：2026-12-05 18:03
- 实施周期：按 Stage A -> Stage B -> Stage C 顺序推进，并同步遵守 `max-lines <= 700`、安静无弹窗、禁用词精简等工程规范。

## 1. 智能对话联网常开优化
- 移除前端聊天框手动「联网」切换按钮，简化用户心智：
  - `apps/web/src/views/chat/components/ChatComposer.vue`：移除 `.web-toggle` 按钮与 `webSearch` 属性/事件。
  - `apps/web/src/composables/useAgentChat.ts`：固定传入 `webSearch: true`。
  - `apps/web/src/views/chat/index.vue`：支持读取 `useDeepDive` (`goodnews:chat:pending`) 并在 `route.query.run === '1'` 时自动触发深挖会话。
- 后端工具链按轮次动态适配：
  - `apps/server/src/agent/tools.ts`：拆解 `toLlmTools({ includeLocalWebTools, includeReadWebpage })`，在使用模型内置 `web_search` / `web_fetch` 时继续暴露本地 `read_webpage` 辅助直读原文。
  - `apps/server/src/agent/runtime.ts`：每轮重算 `useBuiltinWeb` 与工具集（若网关拒绝内置联网，自动记忆并无缝降级到本地 `web_search`）。

## 2. 第一批：精准全网搜 + 设置探针 + 一键深挖
- **全网搜精准化与通道扩展**：
  - 新增 `apps/server/src/services/search/web-channels.ts`：实现 `Reddit` 检索通道（`parseRedditSearchPayload` / `runRedditChannel`）、`AI 联网` 通道（`runAiWebSearchChannel`）及 `linux.do` / `v2ex` / `sspai` 中文社区精选补强（`fetchCommunityGuideHints`）。
  - 修改 `packages/contracts/src/search.ts`、`apps/server/src/api/routes/search.ts`、`apps/server/src/services/search/channels.ts`、`apps/server/src/services/search/service.ts`：扩展 `'reddit' | 'web'` 通道，移除 `dedupeAndSort` 的零命中回退噪音，严格要求 X 通道命中查询词后才入列。
  - 修改 `apps/web/src/views/collect/composables/keyword-search-presets.ts`、`useKeywordSearch.ts`、`keyword-search.css`：接入 `AI 联网` 与 `Reddit` 标签及 v2 检索偏好迁移。
- **设置页能力探测与网关选型**：
  - `packages/contracts/src/models.ts`、`apps/server/src/services/model-config/service.ts`、`apps/server/src/api/routes/models.ts`：新增 `GET /api/v1/models/available`（优先排列推荐的 `flash` 模型并标识 `vision` / `webSearch` / `costTier`），升级 `test()` 进行 `text` / `tools` / `vision` / `webSearch` 四项能力实测。
  - `apps/web/src/api/models.ts`、`apps/web/src/views/settings/composables/useModelConfig.ts`、`apps/web/src/views/settings/index.vue`：接入模型下拉选择与手动切换、四项能力徽标，并移除底部冗余说明。
- **全站一键「深挖」**：
  - 新增 `apps/web/src/composables/useDeepDive.ts`、`apps/web/src/views/collect/components/KeywordSearchResultList.vue`，并在 `GlobalHotPanel.vue`、`DomesticFeedPanel.vue`、`XBloggerPanel.vue` 统一接入 `深挖` 入口。

## 3. 第二批：收藏体系 + 记录与收藏中心 + 截图核查 + Reddit/OpenAI 源
- **SQLite v18 与全站收藏**：
  - 新增 `apps/server/src/infra/db/migrations-v18.ts`（新建 `bookmarks` 与 `monitor_briefs` 表及索引）并接入 `migrations.ts`。
  - 新增 `apps/server/src/services/bookmarks/service.ts`、`apps/server/src/api/routes/bookmarks.ts`（URL 去重/UTM 剥离与自动分类标签 `羊毛` / `工具` / `教程` / `避坑` / `其他`）及前端 `apps/web/src/api/bookmarks.ts`、`apps/web/src/composables/useBookmarks.ts`。
  - 全站各采集卡片补充 `收藏` / `已收藏` 状态切换。
- **统一「记录与收藏」中心**：
  - 重构 `apps/web/src/views/history/index.vue`，拆分 `BookmarksPanel.vue`、`DiagnosisHistoryPanel.vue`、`CollectHistoryPanel.vue`、`EvaluationHistoryPanel.vue`（评价维度采用分数进度条替代表原始 JSON 文本），同步更新 `router/index.ts` 与 `AppSidebar.vue` 导航命名。
- **信息分析多模态截图与静默粘贴**：
  - 后端：`packages/contracts/src/diagnosis.ts`、`apps/server/src/api/routes/diagnoses.ts`、`pipeline/types.ts`、`service.ts`、`app.ts`、`pipeline/normalize.ts` 支持 `imageIds`、相对上传路径 `/api/v1/uploads/...`、纯图片免字发起核查，并在短文本+支持视觉模型时调用 `loadImageParts` 自动识别附图信息。
  - 前端：`apps/web/src/api/resources.ts`、`apps/web/src/views/diagnose/composables/useDiagnosis.ts`、新建 `useDiagnosisImages.ts`、`diagnose/index.vue` 支持 `+ 上传图片`、静默 `Ctrl+V` 贴图、`ChatAttachmentList` 缩略图与 `ImagePreview` 灯箱预览。
- **热点订阅免登录源扩展**：
  - 修改 `apps/server/src/services/hot/triage/{types,lexicon,layer1-clean,layer2-score}.ts`、`global-feeds.ts`、`apps/web/src/api/global-hot.ts`、`GlobalHotPanel.vue`：新增 `Reddit r/LocalLLaMA`、`Reddit r/OpenAI`、`Reddit r/ClaudeAI` 与 `OpenAI News` RSS 共 4 个高信噪比免登录源与 `parseRedditListing` 解析器。

## 4. 第三批：静默后台巡检 + 今日速览
- 后端：新增 `apps/server/src/services/monitor/service.ts`、`apps/server/src/api/routes/monitor.ts`，并在 `app.ts` 接入生命周期管理（`NODE_ENV !== 'test'` 时按配置启动定时器，`onClose` 自动停止；后台刷源强制 `includeX: false`，不拉起任何浏览器窗口；基于前 5 轮 `seen_urls_json` 识别新增条目并生成中文速览）。
- 前端：新增 `apps/web/src/api/monitor.ts`、`apps/web/src/views/collect/components/DailyBriefBar.vue` 并挂载至 `apps/web/src/views/collect/index.vue` 顶部，支持一键巡检、频率与关键词设置、近 6 次速览切换及单条 `收藏` / `深挖`。

## 5. 单测与行数控制踩坑记录
- `bookmarks.test.ts` 初次运行 `app.inject` POST/PATCH/DELETE 返回 403，原因是 `registerSecurity` CSRF 校验要求非 GET 请求携带本地 `origin` 头；补充 `headers: { origin: 'http://127.0.0.1:3000' }` 后全数通过。
- `normalize.ts` 初次在文件中部插入 `import { loadImageParts }`，重构整理至文件顶部规范位置。
- `apps/web/src/api/resources.ts` 通过拆出 `models.ts` / `bookmarks.ts` / `monitor.ts` 保持单文件严格低于 700 行 ESLint 红线。
