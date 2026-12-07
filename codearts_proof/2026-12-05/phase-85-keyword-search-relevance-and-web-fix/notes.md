# Phase 85 工程实施笔记

- 开始时间：2026-12-05 19:45
- 完成时间：2026-12-05 19:56

## 改动清单与说明
1. **阻断 X 搜索侧栏热点噪声**
   - [x-capture.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/hot/x-capture.ts)（676 行）：在 `onResponse` 中限定 `/search?` 页面只解析 `SearchTimeline`，丢弃右侧栏 `useStoryTopicQuery` 趋势数据，避免污染候选并掩盖 X 搜索受限。
   - [channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/channels.ts)（678 行）：跳过 `/i/trending/` 链接并改用 `matchesQueryRelevance` 校验相关性。
2. **关键词边界匹配、核心主体门禁与标签修复**
   - [planner.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/planner.ts)（428 行）：`splitSearchKeywords` 词数上限从 6 提至 10；新增地区限制同义词与 `学生免费` 规则；导出 `matchesVariantInText`（纯 ASCII 词走 `(?<![a-z0-9])...(?![a-z0-9])` 边界匹配，彻底拦截 `ai` 误中 `claims`/`zhuhai`/`taiwan`/`shanghai`）、`isGenericSearchModifier` 与 `matchesQueryRelevance`（有核心实体词时要求至少命中 1 个核心实体词）。
   - [service.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/service.ts)（525 行）：`countKeywordMatches` 与 `dedupeAndSort` 接入精确相关性校验；新增 `filterWithEvergreenFallback` 使 `24h`/`7d` 无新帖时自动保留近期高相关结果并提示。
   - [synthesizer.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/synthesizer.ts)（385 行）：为 `formatMethodSourceLabel` 补充 `reddit` 与 `web` 分支。
3. **流式 AI 联网与强韧补搜降级**
   - [llm-web-search.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/diagnosis/search-providers/llm-web-search.ts)（209 行）：请求改为 `stream: true` 并实现 SSE 流式累积读取（兼容测试环境 JSON 非流式响应），超时增至 45s。
   - [web-channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/web-channels.ts)（388 行）：`runAiWebSearchChannel` 保留最多 10 个查询词（不丢失中文地区限制词）并并发 Google News EN/ZH RSS 与搜狗补搜（超时 42s/8s）；`runRedditChannel` 在直连 `403` 时自动尝试网关联网补搜 `reddit.com`。
4. **回归单测**
   - [keyword-search.test.ts](file:///d:/goodnews/goodnews_ts/apps/server/tests/keyword-search.test.ts)：复现原 4 条 `fd32b44b` 无关新闻场景验证零误放，并校验 9 词保留与 `reddit`/`web` 来源标签格式。
