# Phase 82 工程实施笔记

## 修改文件清单
- `apps/web/src/router/index.ts`：更新 `/collect` 路由元信息为 `信息采集` / `全网搜 · 热点订阅 · 关注博主`。
- `apps/web/src/components/AppSidebar.vue`：侧栏导航文案由 `手动采集` 改为 `信息采集`。
- `apps/web/src/views/collect/index.vue`（648 行 -> 369 行）：重构为 3 Tab 共享工作台（`全网搜` | `热点订阅` | `关注博主`），注入 `useSharedXAuth`，顶栏右侧共享代理指示与 `GlobalHotAuthPopover`，集中渲染人机核验横幅，兼容旧 `?tab=` 查询参数与 `localStorage` 值映射。
- `apps/web/src/views/collect/sources.css`：已删除无用旧样式表。
- `apps/web/src/views/collect/composables/useSharedXAuth.ts`（252 行，新增）：抽离 X 多账号弹窗/登录轮询/Cookie/自动凭证管理与代理状态，提供 `authVersion` 与 `applySourcesMeta` 供子面板协同。
- `apps/web/src/views/collect/composables/useGlobalHot.ts`：注入共享 `SHARED_X_AUTH_KEY`，移除重复 X 登录态与轮询代码。
- `apps/web/src/views/collect/components/GlobalHotAuthPopover.vue` & `GlobalHotSourcePopover.vue`：移除数字步骤圆标；为账号浮层增加右对齐定位支持（默认 `align="right"`），避免顶栏右侧弹出裁切。
- `apps/web/src/views/collect/composables/detect-social-link.ts`（23 行，新增）：识别 Bilibili / 抖音 / 小红书链接、短链、分享文案与独立 BV 号。
- `apps/web/src/views/collect/components/SearchFilterPopover.vue`（286 行，新增）：聚合检索范围、时间范围、AI 提炼视角、通道复选、X 排序、隐藏广告与自定义补充要求，并独立定义 34px 触发按钮样式。
- `apps/web/src/views/collect/components/SearchHistoryPopover.vue`（221 行，新增）：合并最近搜索列表（保留右键 `ContextMenu` 复制 ID 与删除）和分类场景模板，并独立定义 34px 触发按钮样式。
- `apps/web/src/views/collect/components/LinkCollectResult.vue`（162 行，新增）：独立展示链接评论采集任务进度、警告、骨架屏与多格式导出表格（粘性表头 + 悬停细滚动条）。
- `apps/web/src/views/collect/components/KeywordSearchPanel.vue`（691 行） & `keyword-search.css`（181 行）：重构为 4 控件单行搜索栏 + 智能社交链接自动切换评论采集 + `改按关键词搜` / `切回评论采集` 切换条。
- `apps/web/src/views/collect/components/DomesticSourcePopover.vue`（145 行，新增） & `DomesticFeedPanel.vue`（247 行，新增）：将国内 RSS/热搜管理从双栏表格重构为与海外热点同构的弹出信源勾选框 + 统一单栏卡片列表 + `核实` 入口。
- `apps/web/src/views/collect/components/GlobalHotPanel.vue`（536 行）：去除顶栏重复认证与登录条，接入 `#region-switch` 插槽，将平台/排序/查看已过滤条目收拢进单一 `筛选` 浮层。
- `apps/web/src/views/collect/components/UnifiedFeedPanel.vue`（56 行，新增）：整合 `GlobalHotPanel`（海外）与 `DomesticFeedPanel`（国内），提供统一 `海外 | 国内` 分段切换。
- `apps/web/src/views/collect/components/XBloggerFilterPopover.vue`（207 行，新增）、`XBloggerPanel.vue`（501 行） & `x-blogger.css`（145 行）：移除顶栏重复调度池胶囊，收拢博主过滤、汇总视角、转推/回复/自动汇总开关与 `导出 CSV` 至 `筛选` 浮层，监听 `sharedAuth.authVersion` 刷新账号列表，并修正次级筛选行单排自适应对齐。

## 工程注意点
- 所有编辑/新增 `.vue` 与 `.ts` 文件均严格控制在 ESLint `max-lines: 700` 阈值以内。
- 全仓新增浮层均已注册 `pointerdown`（忽略右键菜单传出节点）与 `Escape` 关闭监听，并在 `onBeforeUnmount` 清理。
