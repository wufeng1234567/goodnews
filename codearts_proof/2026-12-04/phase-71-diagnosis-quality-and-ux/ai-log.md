# AI 交互摘要（Phase 71：信息分析质量与交互体验重构）

## 1. 问题诊断

用户针对外网热点条目 `MiniMax-M4` 转入「信息分析（/diagnose）」后的真实输出反馈「我觉得很垃圾 不好用 需要优化」。对照报告逐段拆解，定位出 6 个核心根因：

1. **输入元数据污染**：采集页传入的 `作者：cmrdporcupine`、`来源：Hacker News AI` 被当作核心实体参与检索，ISO 格式日期 `2026-12-04` 未被 `detectTimeHint` 识别。
2. **参考原文链接未生效**：输入中附带的 `原文链接：https://github.com/MiniMax-AI/MiniMax-M4` 被清洗忽略，`fetchStage` 仅围绕搜索命中抓正文。
3. **跨网检索未接入代理且英文策略倒挂**：`search.ts` 使用直连 fetch 未复用 `proxyFetch`；英文检索优先请求搜狗且 DuckDuckGo 固定 `kl=cn-zh`；`filterRelevantHits` 按中文 2-gram 过滤会误杀英文官方技术页。
4. **领域路由与权威分级偏向传统政务/通讯社**：`tech` 议题仍跑通讯社且缺少 GitHub / HuggingFace / arXiv / 英文官网检索域；`identityOf` 未识别官方开源仓库与模型实验室；`buildNextSteps` 在科技发布后仍建议「中国政府网站内搜索」。
5. **正文摘录与总结同质化**：多条卡片停留在泛化表述，缺乏围绕关键参数/状态的结构化归纳摘要与核心事实提炼。
6. **交互链路冗长**：从采集页跳转需阻塞等待接口返回；诊断页面堆砌多处重复复制按钮、逐行「确认/误报/搜一搜」及嵌套卡片，专家复核结论被折叠。

## 2. 方案演进与二次排错

- **第一轮实现**：完成契约扩展（`tech_official` / `en_web` 域、`analysisSummary` / `keyFacts`）、`normalize.ts` 元数据剥离与参考链接提取、`profile.ts` ISO 日期与去重实体提取、`search.ts` 全链路 `proxyFetch` 接入、`points.ts` 技术领域官方定级与科技导向 `nextSteps`、`diagnoses.ts` 新增 `POST /diagnoses/stream` SSE 接口，以及前端 `/collect` → `/diagnose?run=1` 瞬时跳转与倒金字塔极简报告视图。
- **实时 E2E 首轮实测暴露的运行时隐蔽 Bug（task-979 / task-994）**：
  - 全 4 类科技来源域返回 `empty(0)`：实测 `html.duckduckgo.com` 返回 HTTP `202` 验证挑战页；`www.bing.com` 返回 147KB HTTP `200` 有效结果页，但将每条 `<h2 ><a href>` 包裹为 `https://www.bing.com/ck/a?...&u=a1<base64url>`，旧版 `parseBingHtml` 直接丢弃含 `bing.com/ck/a` 的链接；`searchBing` 按中英文写死单一域名且无 `cn.bing.com` / 简化检索词兜底。
  - GitHub / 博客正文摘录过浅：`fetchExcerpt` 直接对整页 HTML 转文本，导航栏/页头提前命中关键词并截断为标题行，未能优先读取 `<article>` / `<main>` 与 `<meta description>`。
- **第二轮针对性修复**：
  - 在 `search.ts` 增加 `decodeNumericEntity`、`resolveBingResultUrl`（解码 `&amp;` 与 `ck/a` 的 `u=a1...` Base64Url 原链）、`simplifyBingQuery`、`www.bing.com` ⇄ `cn.bing.com` 双向自动回退，并将 `searchWeb` 默认顺序切为 `searchBing` 优先。
  - 抽象 `extractReadableHtml` 与 `extractExcerptFromHtml`，优先选取最长 `<article>` 或 `<main>` 正文（回退 `<meta name/property="description|og:description">`），并补充单元测试。
  - 在 `html-engines.ts`（存在内容页时过滤根首页）、`profile.ts`（`buildEnglishQuery` 子串实体去重）、`fetch.ts`（`canonicalUrl` 归一化尾部斜杠/锚点去重）完成联调收口。
