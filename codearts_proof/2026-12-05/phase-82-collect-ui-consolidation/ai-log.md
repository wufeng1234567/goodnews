# Phase 82 AI 交互摘要

## 问题识别
用户反馈「手动采集」页面功能过于分散、工具栏控件拥挤（顶层 5 个 Tab：`多源采集`、`外网热点`、`全网搜`、`关注博主`、`链接采集`；`全网搜` 顶行 8 个控件并排；多处重复展示 X 账号状态与调度/过滤按钮）。

## 整合与去重方案
1. **顶层精简与命名统一**：
   - 将路由与侧栏导航由 `手动采集` 改为 `信息采集`（副标 `全网搜 · 热点订阅 · 关注博主`）。
   - 将 5 个 Tab 合并精简为 3 个底部下划线主 Tab：`全网搜`、`热点订阅`、`关注博主`。
2. **X 账号与代理状态提升至顶栏共享**：
   - 新增 `useSharedXAuth.ts`（`SHARED_X_AUTH_KEY`），把 X 登录/Cookie/自动凭证弹窗、代理状态指示与人机接管横幅集中在 `views/collect/index.vue` 顶栏共享一处，去除 `GlobalHotPanel` 与 `XBloggerPanel` 中的重复入口与数字步骤徽标；认证状态变化通过 `authVersion` 自动同步至 `XBloggerPanel`。
3. **「全网搜」整合「链接采集」并收拢筛选**：
   - 顶行收拢为 4 个等高（34px）控件：`关键词/链接输入框` + `范围·时间` 浮层（`SearchFilterPopover.vue`） + `模板·历史` 浮层（`SearchHistoryPopover.vue`） + `搜索`。
   - 新增 `detect-social-link.ts`，粘贴 Bilibili / 抖音 / 小红书链接或 BV 号 / 分享文案时自动识别并切换为评论采集模式（提供 `评论数量 / 含楼中楼`、`全量`、`采评论` 及 `改按关键词搜` 一键回切）。
4. **「热点订阅」合并海外与国内订阅流**：
   - 新增 `UnifiedFeedPanel.vue`、`DomesticFeedPanel.vue` 与 `DomesticSourcePopover.vue`，通过顶栏左端 `海外 | 国内` 分段开关统一切换，将原先双栏表格与外网卡片流收敛为同一套单栏卡片流、统一 `信源` 浮层和 `核实` 入口；海外模式将平台/排序/已过滤条目查看合并至单一 `筛选` 浮层。
5. **「关注博主」工具栏减负**：
   - 去除重复调度池胶囊，新增 `XBloggerFilterPopover.vue` 收拢指定博主筛选、AI 汇总视角、含转推/含回复/自动汇总开关与 `导出 CSV`，使次级筛选行保持单排清晰。
6. **兼容旧入口**：
   - `views/collect/index.vue` 保留 `?tab=sources|global|link|search|bloggers` 与旧 `localStorage` 状态映射。

## 走查二次修复
首轮实机浏览器走查发现两处问题并已当场修复复测：
- 抽离的子浮层触发按钮（`SearchFilterPopover`、`SearchHistoryPopover`、`XBloggerFilterPopover`）因 Vue `<style scoped>` 隔离未继承父组件按钮边框与圆角，已在各自组件样式内补全统一圆角边框与悬停/激活态。
- 「关注博主」次级筛选行右侧区域在 1280px 视口下发生换行导致 `AI 汇总` 折到第二行，已调整 `.xb-filters__right` 弹性布局与 `.xb-input` 宽度使其保持单排对齐。
