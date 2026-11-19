# 交互摘要（2026-11-19，phase-63）

## 现状盘点（First action）

- 采集器只有 B站 / 抖音 / 小红书，全部是「单链接 → 内容/评论」；
- 迁移到 v7，无 `sources` / `raw_items` / `documents`；
- `/collect` 是单链接输入 + 评论区表格，没有多源、批量、去重。

## 源的真实可用性（2026-11-19 实测）

| 源 | 结果 | 处理 |
|---|---|---|
| IT之家 `https://www.ithome.com/rss/` | 200，解析 30 条 | 启用 |
| 少数派 `https://sspai.com/feed` | 200，解析 10 条 | 启用（补位 36氪） |
| 微博热搜 `weibo.com/ajax/side/hotSearch` | 直接请求 403；带 `Referer: https://weibo.com/` 后 200，51 条 | 启用，请求加 Referer |
| 36氪 `https://36kr.com/feed` | 200 但返回 HTML 首页，`feed-newsflash` / `rss` 同样返回同一 HTML | 默认停用，记录原因 |
| V2EX 热门 API | 连接失败 | 不接入 |
| 抖音热榜 | 需要签名 | 不接入 |

## 管道设计

1. 采集：RSS 用自写轻量解析器（不引入 XML 依赖），热搜用 JSON 解析；
2. 清洗：`stripHtml`（先解码实体再剥标签）、去广告/免责声明、压缩空行；
3. 规范化：URL 去 `utm/spm/from/ref` 等追踪参数与锚点，sha256 作为 `url_hash`；
4. 去重：`documents.url_hash` 唯一，重复条目只刷新清洗结果，不新增行；
5. 检索：`title/content LIKE`，数据量到万级再换 FTS5。

## 关键修复

清洗第一版是先剥标签、后解码实体，导致 RSS 里转义成 `&lt;p&gt;` 的正文在解码后反而变成 HTML 标签，入库的 `content` 里能看到 `<p data-vmark=...>`。改为「先解码、再剥标签、最后再解码一次」，重复采集时刷新已有文档，旧数据自动修正。

## 页面

`/collect` 顶部增加两个 tab：

- **多源采集**（默认）：左侧源列表（启用开关、上次采集时间、失败原因、单源采集、全部采集），右侧已采集文章列表 + 关键词检索；
- **链接采集**：原有 B站/抖音/小红书评论采集与导出，行为不变。
## 第二轮补齐（评估反馈）

- **36氪**：所有官方 RSS 路径（feed / feed-newsflash / feed-article / rss / rss-newsflash / feeds-all）都返回同一个 25KB 前端 HTML；gateway 快讯 API 要求有效 `pageCallback`；RSSHub 不可达。结论是需要浏览器上下文或签名，保留停用并记录；新增 **Solidot** 作为同定位科技源，真实采集 20 条。
- **结果表格**：迁移 v9 增加 `documents.last_status` / `last_seen_at`，采集时写入 `new` / `duplicate`；`/collect` 结果改为四列表格：标题 / 来源 / 发布时间 / 去重状态。
- **中文检索**：`GET /documents?keyword=华为` 真实命中 2 条 IT之家正文，验证不再只依赖单测。