# Phase 85 Prompt 记录

- 时间：2026-12-05 19:34
- 用户原始指令：
  > 关键词：Gemini student plan free Google AI Pro 学生免费 地区限制
  > 综述：本批 4 条均为无关新闻（特朗普格陵兰、珠海航展、游戏旗帜、IShowSpeed 上海），无任何 Gemini 学生免费、Google AI Pro、地区限制或封禁预警的有效信息，无法提炼可执行方案。
  > fd32b44b-0247-4dde-b380-c1a88c0e774a
  > 你看看 为什么啥都没有

## 定位到的问题根因
1. **X 搜索页侧栏趋势噪声污染**：`x-capture.ts` 在 `/search?` 页面仍接收侧栏 `useStoryTopicQuery` 返回的 4 条 `x.com/i/trending/...` 头条新闻。
2. **子串误匹配 + 缺失核心主体词约束**：`splitSearchKeywords` 截断前 6 个词丢掉了 `Pro / 学生免费 / 地区限制`；`ai` 子串匹配命中了 `clAIms` / `zhuhAI` / `tAIwan` / `shanghAI`，且未要求至少命中 `Gemini` / `Google` 等核心主体词。
3. **`AI 联网` 非流式超时 + 无快速补搜源**：`llmWebSearchProvider` 采用 `stream: false` 配合过长查询在 22s 截断超时，且未并发挂载 Google News RSS / 搜狗网页补搜。
4. **`Reddit` 通道被目标 IP 返回 403 且无降级**：`www.reddit.com/search.json` 返回 `HTTP 403`，缺少对 `site:reddit.com` 的联网兜底检索。
5. **24h 严卡误杀攻略与规则说明 + 标签回落错标**：`24h` 过滤掉长效学生资格官方文档与攻略，且 `formatMethodSourceLabel` 将 `reddit` / `web` 误标为 `HN 讨论`。
