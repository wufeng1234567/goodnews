# Phase 103 - AI 交互摘要

针对用户提出的「GoodNews 信息搜索下一步如何优化、是否需要盲目堆更多网站」这一产品与架构问题，结合本地 `goodnews_diagnostics`、`global-feeds.ts` 现状以及近 10 轮实战测试数据，给出清晰取舍与 5 大高 ROI 优化方向：
- **核心判断**：不要跟宿主 `search_web`（Google 索引）拼泛网站数量，避免引入 CSDN/SEO 水文噪声；应聚焦「宿主摸不到、摸不深、留不住」的高信噪一手社区、评论区深读与本地增量沉淀。
- **Top 5 务实优化方向**：
  1. 补齐高信噪免登录一手源（V2EX / NodeSeek / Telegram 公开频道 `t.me/s/` / Reddit RSS 替代 + 扩充实操 X 博主 + 配置免费索引 Brave/Tavily/Serper）。
  2. 本地已沉淀库启用 SQLite FTS5 全文检索 + 中英同义词，替代 `LIMIT 360` 内存扫。
  3. 扩展「通用一手深读器」（HN 评论树、GitHub Releases/Issues、V2EX 回复、网页 JSON-LD `datePublished` 精确日期提取），与宿主 `search_web` 形成完美接力。
  4. MCP 探测失败自动静默拉起后端 + 后端零 LLM 成本定时保鲜，消除手动运维与热榜滞后。
  5. 按意图智能路由通道，削减无关通道水文并压缩响应时间。
