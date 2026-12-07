# AI 交互摘要（Phase 73：关键词跨网实搜 / 「全网搜」）

## 1. 需求澄清与痛点分析

- 现有「外网热点」页搜索框仅能在本地已抓取的 10 个固定新闻/论文源做前端关键字过滤，无法按用户输入的主题主动去外网或国内跨网检索。
- 用户明确了核心目标：
  1. **海外端重点搜 X（Twitter）实操经验**：不是泛泛找免费 API 聚合站，而是关注「改区/跨区（日区/土耳其等）低价订阅会员」「学生与教育免费认证」「官方课程或活动赠额度（如 Gemini / Google AI Pro / ChatGPT Plus 等）」；
  2. **国内端关注国产大模型厂商新闻与中文实操攻略**；
  3. 同步复用 GitHub / HN 辅助检索，并由 Flash 模型完成自动扩词与可实操「方法/渠道清单」提炼（实时流式呈现）。

## 2. 架构设计（多通道实时流 + Flash 扩词提炼 + 历史落库）

1. **智能检索规划（[planner.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/planner.ts)）**：
   - 自动识别检索意图（`deals` 优惠改区/认证、`vendor_news` 国产厂商动态、`general` 通用），区分 `all` / `overseas` / `domestic` 范围。
   - 对 X 不附加 `min_faves` 门槛，避免遗漏新鲜低赞的真实省钱/活动帖；对中文攻略（搜狗 + Bing CN）强制收敛至 2~4 个关键词，避开长词触发品牌官网首页兜底的问题。
2. **五路并发实搜（[channels.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/channels.ts)）**：
   - **X 推文**：复用 `captureXHot` 无头会话一次抓取中英文双查询，识别并单独标记「代过/小店供货/人工发货」类商业广告（`isAdOrReseller`），不误杀真实 DIY 经验帖。
   - **国内厂商新闻**：接入 Google News ZH RSS（`hl=zh-CN&gl=CN&ceid=CN:zh-Hans`），免登录稳定返回 DeepSeek、豆包、通义千问、智谱、MiniMax 等国内厂商最新报道。
   - **中文攻略**：并行查询搜狗网页与 Bing CN，过滤首页及登录/词典噪点。
   - **GitHub & Hacker News**：按 `stars:>20` 与 Algolia API 实时补充。
3. **来源锚定提炼（[synthesizer.ts](file:///d:/goodnews/goodnews_ts/apps/server/src/services/search/synthesizer.ts)）**：
   - `groundMethods` 强制要求每条方法通过 `sourceIndexes` 严格绑定真实抓回的条目 URL，杜绝模型编造链接；同时输出适用地区/入口、实操要点、风控/时效提醒以及英文结果中文简介。
4. **双入口联动**：
   - **采集页「全网搜」Tab**：支持一键快捷词、通道/X排序/`Flash`提炼/隐藏代过广告开关（`localStorage` 持久化）、SSE 边抓边出、历史回看、`复制清单`、导出 CSV 及一键转 `/diagnose` 交叉核查。
   - **对话页工具 `keyword_search`**：识别「羊毛/低价/跨区/学生认证/优惠/全网搜」等提问直接调用并渲染 `SearchReportBlock` 卡片。
