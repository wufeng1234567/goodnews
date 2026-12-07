# Phase 92 - AI 交互与架构推演摘要

- **日期**：2026-12-05 / 2026-12-06
- **目标**：将 GoodNews 转型为面向外接 Agent 的轻量 MCP 情报中枢，适配 **Antigravity（反重力）** 与 **DeepSeek Harness（`dsh`）**，并打通「调用取证 → 模型分析 → 自我诊断与改进落库」闭环。

## 1. 关键架构决策（为什么这样做）

### 决策 A：HTTP 桥接（Stdio MCP -> 后端 `18610` / `18600`）而非直连 SQLite
- **原因**：GoodNews 当前同时运行 Web UI（开发 18620 / 生产 18600）与多宿主 Agent（Antigravity + 并发 `dsh` headless/web worker）。如果 MCP 进程直接打开 SQLite 文件并启动 Playwright/Cookie 抓取，会造成 WAL 锁竞争、浏览器 profile 占用冲突与状态割裂。
- **方案**：`@goodnews/mcp`（`apps/mcp`）通过 `GoodNewsHttpClient` 自动探测 `GOODNEWS_API_URL` -> `127.0.0.1:18610` -> `127.0.0.1:18600`（附带本地 Origin `http://127.0.0.1:18620`），复用单一后端进程、数据源与热榜缓存。

### 决策 B：默认禁用内部 LLM（`useLlm: false`）+ 两层渐进披露
- **问题**：宿主 Agent（Antigravity / `dsh`）自身已挂载强推理 LLM。若 GoodNews 检索工具仍开启内部 LLM 总结，会造成双重 Token 浪费、二次幻觉和长耗时阻塞。
- **方案**：
  - `goodnews_search`、`goodnews_hot_feeds` 等召回工具固定传 `useLlm: false`，只做结构化多通道采集与紧凑摘要返回。
  - **Layer 1 紧凑召回**：`goodnews_search`、`goodnews_x_posts`、`goodnews_hot_feeds` 返回带截断提示的精简字段（ID、时间、作者、基础指标、摘要与原文 URL）。
  - **Layer 2 按需深读**：宿主 LLM 对 2~4 条高价值线索按需调用 `goodnews_read_x_tweet`（免登录走公开 FxEmbed 抓单条正文与回复）或 `goodnews_inspect_topic`（读取主题详情与社区踩坑证据）。

### 决策 C：严格脱敏的自我迭代闭环（Telemetry + Diagnostics + Feedback）
- **闭环链路**：
  1. 宿主 Agent 每次答疑结束后可按 `goodnews-intel` 技能规范调用 `goodnews_diagnostics`（只返回聚合计数、匿名通道失败率、脱敏配置标志，绝不透出任何私人 handle/邮箱/Cookie）检查管道健康度。
  2. 通过 `goodnews_log_feedback` 将本次问答暴露的数据缺口（`gaps`）、质量评分（`qualityScore` 1~5）和可执行迭代建议（`suggestions`）持久化写入 SQLite v21 `intel_feedback` 表。
  3. 当用户要求改进 GoodNews 时，宿主 Agent 调用 `goodnews_list_feedback` 与 `self_iterate_goodnews` Prompt，基于真实积压的线上缺口定位代码改动。

## 2. 双宿主接入策略

1. **Antigravity（反重力）**：
   - 注册全局 MCP Server 到 `C:\Users\liu\.gemini\config\mcp_config.json`（server key：`goodnews`）。
   - 创建原生插件 `C:\Users\liu\.gemini\config\plugins\goodnews\`（`plugin.json`、`rules/AGENTS.md`、`skills/goodnews-intel/SKILL.md`），让新开对话即可自动发现规则与 2 层调用技能。
2. **DeepSeek Harness（`dsh`）**：
   - 在 `C:\Users\liu\.dsh\cordis.patch.yml` 追加 `id: mcp-goodnews`（`@deepseek-ai/dsh-mcp-client`，stdio），使 `headless` 与 `web` profile 共享同一 MCP 配置。
   - 安装技能文件到 `C:\Users\liu\.dsh\skills\goodnews-intel\SKILL.md`。

## 3. 首次实弹自我迭代成果（`dsh` 真实跑出的发现）

使用 `dsh`（`jobId: dsh_mxaln2lu_0e3f81`，`workbuddy/deepseek-v4.1-flash`，`85.3s`）以零人工干预方式真实走通整条链路后，AI 自主执行了 4 个 MCP 工具并沉淀了首条真实可执行的自迭代工单 **`a4875f28-69b0-4c95-a294-2f0c1b407770`**（`qualityScore: 3`，`status: open`），精准指出了下一轮高价值工程优化点：
1. **列表 vs 深读指标漂移**：`goodnews_x_posts` 列表中某条 `@zhuxufng154415` 推文显示 `513 赞 / 69 转`，但 `goodnews_read_x_tweet` 实时回水为 `601 赞 / 158 回复`，建议列表返回 `metricsUpdatedAt` 并同步校准快照。
2. **列表层截断导致 `t.co` 与关键数字丢失**：摘要把 `https://t.co/...` 截断，必须逐条深读才能取证，建议语义切分或展开真实链接。
3. **单一博主集中度偏高**：搜索 `Gemini` 5 条 X 推文中有 4 条来自同一公开博主 `@zhuxufng154415`，建议引入同 handle 上限多样性重排并扩充中文实操号源。
4. **外部通道与索引短板**：近期 10 次搜索中有 6 次出现 Reddit 403，且当前未配置免费搜索索引（`indexProvider: 'none'`）与有效 X 登录态（2 个账号均 `suspended`），影响长 query 稳定性。
