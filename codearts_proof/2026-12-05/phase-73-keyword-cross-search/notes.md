# 改动记录与文件清单（Phase 73）

## 1. 契约、数据库迁移与后端核心（均 < 700 行）

- `packages/contracts/src/search.ts` (121 lines) & `packages/contracts/src/index.ts` (7 lines)：定义 `KeywordSearchScope`、`KeywordSearchChannel`、`KeywordSearchPlan`、`KeywordSearchItem`、`KeywordSearchMethod`、`KeywordSearchReport`、`KeywordSearchHistoryEntry`、`KeywordSearchStreamEvent` 契约类型。
- `apps/server/src/infra/db/migrations.ts` (531 lines)：新增第 14 号迁移 `keyword_searches` 表与创建时间索引。
- `apps/server/src/services/search/planner.ts` (243 lines)：意图识别、品牌与区服规则扩词 + Flash 扩词及 `zhGuideQuery` 短词钳制。
- `apps/server/src/services/search/channels.ts` (562 lines)：实现 `x`、`domestic_news`、`zh_guides`、`github`、`hn` 五路采集通道，含 `isResellerOrAd` 代过广告标记与 Google News 媒体后缀拆分。
- `apps/server/src/services/search/synthesizer.ts` (230 lines)：Flash 提炼可实操方法清单、`groundMethods` 来源链接严格锚定、英文条目生成中文简介。
- `apps/server/src/services/search/service.ts` (324 lines)：并发调度、跨通道去重排序、SSE 事件推送与 SQLite 历史保存/清理（最多保留 30 条）。
- `apps/server/src/services/search/tool.ts` (59 lines) & `apps/server/src/api/routes/search.ts` (116 lines)：提供 `POST /api/v1/search/stream`（带 15s 心跳与断连取消）、`POST /api/v1/search`、`GET /api/v1/search/history`、`GET /api/v1/search/:id`、`DELETE /api/v1/search/:id`。
- `apps/server/src/app.ts` (174 lines)、`apps/server/src/agent/events.ts` (52 lines)、`apps/server/src/agent/tools.ts` (560 lines)、`apps/server/src/agent/planner.ts` (87 lines)、`apps/server/src/agent/runtime.ts` (660 lines)、`apps/server/src/services/llm/prompts/agent.ts` (55 lines)、`apps/server/tests/__snapshots__/prompts.test.ts.snap`：完成 `keyword_search` 工具注册、规则规划优先路由、90s 超时适配及纯英文提示词同步。

## 2. 前端 API、页面组件与单测

- `apps/web/src/types/agent.ts` (83 lines) & `apps/web/src/api/search.ts` (158 lines)：前端类型镜像、SSE 读取复用及历史查询接口封装。
- `apps/web/src/views/collect/composables/useKeywordSearch.ts` (334 lines)：偏好配置 `localStorage` 持久化、挂载自动恢复最新历史、流式接收各通道结果、转交 `/diagnose?run=1`、复制清单与 CSV 导出。
- `apps/web/src/views/collect/components/KeywordSearchPanel.vue` (532 lines)：极简搜索栏 + 范围切换 + 快捷词 + 折叠配置项 + 吸顶三段式进度条 + 提炼方法清单卡片 + 去重来源列表（支持代过广告隐藏开关）。
- `apps/web/src/views/collect/index.vue` (637 lines)：新增「全网搜」Tab 并接入 `KeywordSearchPanel`。
- `apps/web/src/views/chat/components/SearchReportBlock.vue` (79 lines) & `apps/web/src/views/chat/components/BlockRenderer.vue` (635 lines)：新增聊天页 `search_report` 卡片展示。
- `apps/server/tests/keyword-search.test.ts` (156 lines)：6 项单元测试，覆盖策略规划、范围隔离、代过广告识别、Google News 标题解析、来源链接锚定、SQLite 持久化及 Agent 规划路由。

## 3. 踩坑与修复总结

- `LlmClient.complete` 第二参数为 `AbortSignal` 而非选项对象；`FeedItem` 摘要字段为 `content`；`apps/web` 未直接依赖 `@goodnews/contracts` 包：修正签名与类型镜像后全仓 `typecheck` 零报错通过。
- `prompts.test.ts` 强校验系统提示词正文不得含中文字符：去除 `agent.system` 示例中的中文括注后 8/8 通过并同步快照。
