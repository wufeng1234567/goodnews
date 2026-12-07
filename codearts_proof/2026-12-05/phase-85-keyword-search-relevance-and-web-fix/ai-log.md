# Phase 85 AI 交互摘要

- **排查方法**：直查 `GET /api/v1/search/fd32b44b-0247-4dde-b380-c1a88c0e774a` 原始 JSON 与各搜索/抓取通道链路源码，结合本机实测各通道返回状态，精确定位 5 处叠加故障：
  1. X 搜索页捕获 `useStoryTopicQuery` 右侧栏 4 条与查询无关的 `x.com/i/trending/*` 新闻（特朗普格陵兰、珠海航展、GTA VI、IShowSpeed 上海）；
  2. `splitSearchKeywords` 截断前 6 词丢掉 `Pro / 学生免费 / 地区限制`，同时 `ai` 子串匹配误把 `claims / zhuhai / taiwan / shanghai` 当成命中且缺少核心主体词（`Gemini / Google`）必中校验；
  3. `llmWebSearchProvider` 采用 `stream: false` + 22s 超时导致在 16s~25s 区间被直接中止；
  4. `Reddit` 搜索接口在当前节点返回 `HTTP 403`，缺少联网兜底；
  5. `24h` 严卡时间过滤与 `scope=overseas` 截词限制导致长效学生优惠官方页面无法入池，且 `formatMethodSourceLabel` 漏判 `reddit` 与 `web`。
- **修复与实测效果**：修复后使用完全一致的请求参数实测 `POST /api/v1/search`，成功清除全部 4 条无关新闻（`trending = 0`），直接产出 Google 帮助中心（`support.google.com/googleone/answer/17422238`）、Google One 学生优惠条款及 4 条可执行步骤/地区限制/续费避坑结论。
