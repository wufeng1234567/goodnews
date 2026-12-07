# AI 交互摘要

## AI 给出的方案骨架
1. 数据源选型对比: X 官方 API v2 付费层 / twscrape 逆向 GraphQL 账号池 / 商业数据商(Apify、Bright Data dataset)
2. 关键词矩阵四维: 产品维度 x 价格维度 x 手法维度 x 语言维度, 脚本笛卡尔积生成 query
3. X 高级搜索语法模板: since/until、filter:links、min_faves、lang、from、list:
4. seed 账号扩散: 关注 KOL -> following/followers 扩散 -> list 监控
5. 落库 schema: tweet 主键去重 + 外链抽取 + 二次抓取(TG/Notion/GitHub)
6. LLM 打标: 把噪声推文转成 {产品, 手法, 区域, 价格, 是否需要VPN, 失效风险} 结构化字段
7. 方法生命周期判断: 哪些手法结构性失效快

## 结论
X 侧的核心不是"抓得到"(twscrape 就够), 而是"词表设计 + 账号池寿命 + 外链二次穿透"。
