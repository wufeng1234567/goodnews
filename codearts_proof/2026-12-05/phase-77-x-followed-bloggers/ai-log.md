# Phase 77 AI 交互摘要

- 日期：2026-12-05
- 主题：X 重点关注博主追踪、个人关注名单同步与「我的关注流」直抓

## 关键设计与决策
1. **双模式协同（「重点博主」+「我的关注流」）**：
   - **重点博主 (`tracked`)**：围绕用户精选的高信号博主（首次预置 `@zhuxufng154415` BanXian 并通过设置标志防删除后复活），按每批 5 位组装 `(from:a OR from:b ...) since:YYYY-MM-DD` live 查询，交由 Phase 76 多账号调度池并发分摊；若某位博主聚合检索 0 条，自动对最多 4 个缺口博主回退主页 `UserTweets` 补抓兜底。
   - **我的关注流 (`following`)**：使用 `account_bound` 策略强制走选定账号打开 `x.com/home`，先定位并点击「正在关注 / Following」Tab 过滤掉推荐流噪音，拦截 `HomeLatestTimeline` 获取实时关注动态。
   - **一键同步关注名单 (`syncFollowing`)**：使用选定账号打开 `x.com/following` 拦截 `Following` GraphQL（兼容 `core` 与 `legacy` 用户结构），返回候选人并标记已追踪状态，供批量分组导入。
2. **针对性抓取与解析优化**：
   - 新增 `parseXFollowingUsers` 与 `parseXBloggerTweets`（`x-parser.ts`），取消外网热榜的高赞门槛，保留 `note_tweet` 长推全文，准确区分 `original`（含博主自回复线程）/ `quote`（附带被引用原文 `quotedText`）/ `retweet` / `reply`，默认过滤纯转推与回复他人的碎片帖并支持前端勾选展开。
3. **AI 汇总与复用交互**：
   - `summarizer.ts` 并行执行主题聚类要点汇总（35s 超时，所有引用 URL 严格校验源于输入推文）与英文推文 `zhBrief` 速览翻译（20s 超时）；未配置 API Key 或超时时优雅降级为规则统计摘要。
   - 新增 `XBloggerPanel.vue` 与 `XBloggerManagerModal.vue` 并挂接至采集页 `关注博主` Tab；复用 `ContextMenu.vue` 实现历史汇总右键复制 ID / 删除；在「全网搜」与「外网热点」的 X 推文卡片作者旁新增一键 `+ 追踪` / `已追踪`。
