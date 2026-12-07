# Phase 83 AI 交互摘要

本阶段采用 3 个串行门禁（Stage A -> Stage B -> Stage C）完成全部三批能力升级与智能对话联网常开优化，并完成全量构建与前后端联调验证：

- **Stage A（智能对话联网常开 + 精准全网搜 + 设置探针 + 一键深挖）**：
  - 去掉聊天框手动「联网」切换按钮，默认保持模型内置联网能力开启；`AgentRuntime` 与 `toLlmTools` 按轮次动态切换工具集，支持在原生 `web_search`/`web_fetch` 旁保留 `read_webpage` 并在网关拒收内置工具时自动平滑降级到本地搜索工具。
  - 新增 `web-channels.ts` 实现 `Reddit` 与 `AI 联网`（`web`）通道、中文高信噪技术社区补强（`linux.do` / `v2ex` / `sspai`），并在 `channels.ts` / `service.ts` 修复零命中偏题噪音。
  - 升级 `/api/v1/models/available` 与 `POST /api/v1/models/test` 进行四项真实能力探测（文本、工具调用、视觉、原生联网），前端设置页支持网关可用模型点选并精简底部冗文。
  - 全站信息采集卡片接入一键 **`深挖`**，携标题/摘要/链接进入智能对话自动拆解。

- **Stage B（知识沉淀 + 多模态核查 + Reddit/OpenAI 热点扩展）**：
  - 新增 SQLite v18 迁移（`bookmarks` 与 `monitor_briefs`），实现 `/api/v1/bookmarks`（URL 规范化去重与自动标签识别 `羊毛` / `工具` / `教程` / `避坑` / `其他`）及全站采集 `收藏` / `已收藏` 按钮。
  - 将 `/history` 升级为 4 标签 **`记录与收藏`** 中心（`收藏夹` / `核查记录` / `搜索与汇总` / `评价记录`），使用分数进度条展示维度评价，淘汰原始 JSON 文本。
  - 打通 `/diagnose` 静默 `Ctrl+V` 截图粘贴、本地图片上传、OCR 识别与视觉模型兜底提取（`normalize.ts` + `loadImageParts`）及 `ImagePreview` 灯箱。
  - 外网热点订阅新增 `Reddit r/LocalLLaMA`、`Reddit r/OpenAI`、`Reddit r/ClaudeAI` 与 `OpenAI News` RSS 共 4 个免登录数据源及 `parseRedditListing` 解析器。

- **Stage C（静默后台巡检 + 今日速览）**：
  - 实现 `MonitorService`、`/api/v1/monitor/*` 路由与 `/collect` 顶部可折叠 `DailyBriefBar.vue`：纯 HTTP/RSS/API 静默抓源（不拉起浏览器窗口）、基于近期已见 URL 去重标识新增条目、支持频率与关键词设置及 `NODE_ENV=test` 下禁用真实定时器。

- **联调与界面验收**：
  - 实时后端服务（`127.0.0.1:18610`）通过健康检查、34 个可用模型排序、4 项能力探针实测、14 个外网热点源与收藏完整闭环。
  - 浏览器子代理对 `http://127.0.0.1:18620`（`1280x800`）全部 5 个视图完成检查，主机侧实证记录（`BROWSER_HOST_FACTS`）确认已访问 `http://127.0.0.1:18620` 且无拦截来源，最新截图位于对话证据目录 `browser_evidence/55a1bd64-dde4-4f74-b3f8-c145422c295d/final_step_52.png`；所有截图均不涉及真实 Cookie / 密钥。
