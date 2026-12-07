# Phase 84 工程实施笔记

- 开始时间：2026-12-05 18:50
- 完成时间：2026-12-05 19:03

## 1. 后端「AI 鉴定」能力重构
- `packages/contracts/src/inspect.ts` & `index.ts`：定义 `InspectVerdict`（`real_perk` / `useful_tool` / `hype_pr` / `reseller_ad` / `expired` / `unverified`）、`ItemInspectionView`、`InspectStreamEvent` 等共享契约。
- `apps/server/src/infra/db/migrations-v19.ts` & `migrations.ts`：新增 SQLite v19 迁移 `item_inspections` 表（按 `url_hash` 唯一去重缓存）。
- `apps/server/src/services/inspect/service.ts`：
  - **Step 1 (`page`)**：通过 `readWebpageContent` 直读目标链接正文，提取具体额度、定价与前置条件。
  - **Step 2 (`community`)**：并发查询 `Reddit`（`runRedditChannel`）、`Linux.do / V2EX / 少数派`（`fetchCommunityGuideHints`）与 `Hacker News`（`runHnChannel`），命中不足时补走模型内置 `llmWebSearchProvider`，汇总真实口碑与风险预警。
  - **Step 3 (`synthesize`)**：使用精简英文 System Prompt 指导模型输出中文三段式结论（定性判断、实操干货、避坑与社区口碑），无 Key 或异常时平滑回退到确定性启发式规则（`buildHeuristicInspection`）。
- `apps/server/src/api/routes/inspect.ts` & `app.ts`：暴露 `POST /inspect`、`POST /inspect/stream`（SSE 心跳+中断控制）、`GET /inspect`、`GET /inspect/by-url`、`DELETE /inspect/:id`。

## 2. 前端就地分栏抽屉与全站动作收敛
- `apps/web/src/api/inspect.ts` & `apps/web/src/composables/useItemInspector.ts`：实现共享单例抽屉状态、流式进度订阅、`verdictCache` 与一键带入智能对话（`inspectToChat`）。
- `apps/web/src/components/ItemInspectDrawer.vue` & `apps/web/src/App.vue`：实现可拖拽调宽（`320~540px`，记忆于 `gn_inspect_drawer_w`，双击复位 `390px`）、窄屏自动浮层抽屉、3 步骨架进度、`Esc` 关闭及切换至 `/` 或 `/settings` 自动收起。
- **导航与页面收敛**：
  - `AppSidebar.vue` 移除 `信息分析`；`router/index.ts` 将 `/diagnose` 重定向至 `/collect`；删除过时的独立 `/diagnose` 页面组件、Composable 与 `DiagnosisHistoryPanel.vue`（保留 `conclusion.ts` 供既有单测复用）。
  - `DailyBriefBar.vue`、`KeywordSearchResultList.vue`、`KeywordSearchPanel.vue`、`useKeywordSearch.ts`、`GlobalHotPanel.vue`、`useGlobalHot.ts`、`DomesticFeedPanel.vue`、`XBloggerPanel.vue`、`useXBloggers.ts`：消除 `深挖`/`核实` 双按钮分叉，统一收敛为 **`收藏` + `鉴定`**（关注博主保留 `复制`）。
  - `InspectHistoryPanel.vue` & `history/index.vue` & `BookmarksPanel.vue`：第二标签页升级为 `鉴定记录`，支持定性筛选、关键词检索、点击在右侧抽屉打开详情与移除。
  - `HotListBlock.vue` & `views/chat/index.vue`：热榜卡片改为就地打开 `ItemInspectDrawer`，首页场景标签更新为实用向 `避坑核查`。

## 3. 踩坑与修复记录
- `apps/server/src/services/inspect/service.ts`：`extractInspectQuery` 初始先剥离 `Show HN:` 再剥离 `[...]` 标签，导致 `@handle: [免费羊毛] Show HN: ...` 前缀残留；调整为先剥离方括号标签并 `trim()` 后再匹配 `@handle:` 与 `Show/Ask/Launch HN:`，单测通过。
- `apps/server/src/infra/net/proxy.ts` 基于 `undici` `fetch` 发起网络请求，因此给 `buildApp` 增加可选 `inspectHelpers` 注入点使 `inspect.test.ts` 实现零外网依赖且毫秒级运行。
- 所有新增与改动非测试文件均控制在 700 行 ESLint 红线内（`InspectService` 580 行、`ItemInspectDrawer` 452 行、`KeywordSearchPanel` 662 行）。
