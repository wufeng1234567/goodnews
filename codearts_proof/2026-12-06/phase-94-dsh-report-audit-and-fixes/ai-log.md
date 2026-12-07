# Phase 94 - AI 交互摘要

## 一、对 `dsh` 体验报告的客观评估（合理点 vs 误导点）

基于本地代码与真实运行态核查，`dsh` 报告中的 6 类问题**大部分切中真实工程短板**，但有 2 处容易引起误判的表述：

### 1. 真实合理、值得立即修复的缺陷
- **并发与单通道超时拖垮整批（真问题）**：`web-channels.ts` 中 `AI_WEB_TIMEOUT_MS = 90_000`，且 `service.ts` 内的 `Promise.all(tasks)` 缺少单通道独立截止保护；当多个搜索并发执行或某条通道阻塞时，整个 `/api/v1/search` 请求被拖过客户端 90s 超时而全部作废。
- **错误对象序列化风险（真问题）**：`apps/mcp/src/client.ts` 仅检查 `errObj?.message`，若下游返回结构非标准字符串，仍存在序列化成 `[object Object]` 的隐患。
- **列表与深读指标不同步 + 单作者垄断 + 链接截断（真问题）**：`goodnews_read_x_tweet` 拉到最新点赞/回复数后未回写 `x_blogger_posts`；`compactBloggerPosts` 缺少 `metricsUpdatedAt`、未按作者交错重排（同一高产博主占 4/5 条），且 `clip()` 会把 `https://t.co/...` 从中间截断。
- **GitHub 通道泛匹配噪音（真问题）**：多词查询未限定 `in:name,description,topics`，导致高星模板仓库盖过精准仓库。

### 2. 存在误导或背景偏差的描述（需澄清）
- **「X 通道几乎废（2 账号全 suspended）」属于半误导**：这两个旧账号在 Phase 90 前已被平台冻结；系统已刻意切换为 `zero_login` 无号公开模式（16 位重点博主 + 免登录 FxEmbed 深读 + 可选免费搜索索引）。`suspended` 状态被如实检测并跳过反而是保护机制，并非 X 通道失效。
- **「同一 query 24h 内 `totalItems` 在 4~16 剧烈波动」有偏差**：核对 `diagnostics.recentSearches` 实为不同参数/不同 query 的结果差异，而非同一条检索随机大幅波动；`indexProvider=none` 仅影响 X 通道的网页索引兜底，不影响 GitHub/HN/国内新闻/Web 通道。
- **「博主库偏官方号」属于场景覆盖不足，而非 Bug**：当前 16 个内置种子偏 AI 官方动态，针对「工具排障 / 优惠实操」确实偏少，后续可在前端或 `goodnews_manage_sources` 按需补充。

## 二、本次已完成修复的清单

1. **单通道超时隔离与并发稳定**（`service.ts`、`web-channels.ts`、`client.ts`）
2. **Reddit 通道增加 `old.reddit.com` 备用请求与独立 15s 兜底上限**（`web-channels.ts`）
3. **深读指标回写同步 + `metricsUpdatedAt` + 按作者交错去重 + 防截断 URL**（`feedback-service.ts`、`intel.ts`、`formatters.ts`）
4. **GitHub 通道多词精准匹配范围收紧**（`dev-channels.ts`）
