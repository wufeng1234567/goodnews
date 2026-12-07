# Phase 75: 全网搜时间范围筛选与薅羊毛提炼优化 — AI 交互摘要

## 1. 背景与用户需求

基于对历史搜索记录 `af137f91-91b9-48df-83f2-4aa604b3f14c`（`gemini 免费` / `overseas`）的质量审计，AI 指出了 4 个关键问题并提出优化方案；用户确认实施这 4 项优化，并额外要求增加时间范围筛选（“设置抓取多久以前的信息”）。

## 2. 审计结论与优化方案设计

### 2.1 `af137f91` 审计发现的问题
1. **排序与同义词错位**：搜索 `免费` 时，含“羊毛”“港币”“0刀”“34元/月”等高频薅羊毛高价值帖得分不如泛泛提到 `free` 的帖子。
2. **清单提炼空泛**：LLM 把大量篇幅分配给 `GitHub` 文档与泛泛的 `AI Studio` / `Tasks` 说明，反而漏掉具体学生认证、课程白嫖、低价跨区实操与封号风险提醒；GitHub 来源标签也出现截断。
3. **带货广告与噪声穿透**：X 上“到货了、限量兑换、卖完就没了”及“Prompt Mastery Guide”等引流帖未被识别；`gemini://` / `gemini capsule` 等非 AI 协议内容混入结果；作者名显示出现 `@@username`。
4. **缺少时间范围控制**：无法按 `24h` / `7d` / `30d` / `90d` / `all` 限制信源抓取与入榜时效。

### 2.2 本期架构与关键修复决策
- **端到端 `timeRange` 透传与持久化**：
  - 在 `packages/contracts`、`apps/web/src/api/search.ts`、`apps/server/src/api/routes/search.ts`、`tool.ts` 及 `agent/runtime.ts` 增加 `KeywordSearchTimeRange = '24h' | '7d' | '30d' | '90d' | 'all'`（默认 `'30d'`），并在对话 `buildArgs` 中自动识别时间短语。
  - 前端 `useKeywordSearch.ts` 将选定值持久化至 `localStorage`（`goodnews:kw-search:prefs:v1`），在 `KeywordSearchPanel.vue` 顶部提供简洁下拉选择器（`24小时内` / `近 7 天` / `近 3 个月` / `不限时间`）。
- **5 通道查询级 + 后置双重时间过滤**：
  - `channels.ts` 为 X (`since:YYYY-MM-DD`)、Google News ZH RSS (`when:${days}d`)、Bing CN (`filters=ex1%3a%22ez1|2|3%22`)、GitHub (`pushed:>=YYYY-MM-DD`)、HN (`created_at_i>${cutoff}`) 注入时间参数，同时 `service.ts` 通过 `filterByTimeRange` 在排序前逐条拦截超期内容。
- **提炼超时根因定位与并行拆分（踩坑与解决）**：
  - 首轮实测时，单次 Flash LLM 调用同时生成 `summary` + `methods` + `resellerIndexes` + 大样本 `briefs`，耗时 `28010 ms` 触发超时，导致 `methods` 退化为空。
  - 改为并行双路：`runMain` 专注核心 `summary` / `methods` / `resellerIndexes`（`MAX_SAMPLE = 24`，X 传完整前 280 字避免标题重复，超时 `45_000 ms`），`translateEnglishBriefs` 并行翻译英文条目的中文速览（`22_000 ms`）。针对未显式指定 API/GitHub 的 `deals` 检索，`sampleItemsForSynthesis` 限制采样配额 `{ x: 20, domestic_news: 6, zh_guides: 5, github: 0, hn: 2 }`。

## 3. 实测对照结论

在本地 `18610` 服务实测 `gemini 免费`（`scope: "overseas"`, `timeRange: "7d"`，记录 ID `548ed29d-cd00-4bc7-a809-cc9c0343e391`）：
- 全流程 `44288ms` 完成，入库 `46` 条，`STALE_OUT_OF_7D: 0`，拦截/标记引流及带货广告 `2` 条，输出 5 条带具名 X 信源的可实操方法及 12 月权益收紧预警（注：并行翻译通道在 22s 限时下仍有 23 条英文条目未附带中文速览，已在报告中按实测值如实记录）。
