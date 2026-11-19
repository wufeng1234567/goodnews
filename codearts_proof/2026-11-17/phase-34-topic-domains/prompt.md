# P1 需求与实现（2026-11-17，phase-34）

## 用户需求

> 中国政府网站内搜索：咖啡 三杯 十年
> Reuters 站内搜索 用户询问的是某些知识点信息 他去中国政府找不合理吧
> 看看 还可以怎么继续优化

## 问题

检索域固定为 7 个，且 `gov_cn` / `fact_check` 强制追加 `site:`。LLM 生成的每条检索式被强行分到这些域里，导致「咖啡延寿」这种健康类断言也去中国政府网和路透社检索。

## 方案

1. 画像新增 `topic`：health / science / tech / policy / finance / general，启发式识别。
2. 新增两个域：`health_official`（WHO / 国家卫健委 / CDC）、`academic`（PubMed / Nature / Lancet / NEJM）。
3. 每个域声明 `topics`，检索阶段只跑与当前 topic 匹配的域。
4. `strictSite` 改为域级字段，Bing 中文等语义检索域不再追加 site:。
5. LLM 检索式新增 `academic` channel。

## 效果

- 健康类：health_official + academic + bing_zh + bbc + fact_check（5 域），不跑 gov_cn / reuters / ap
- 政策类：gov_cn + bing_zh + reuters + ap + bbc + fact_check（6 域）
- 科技类：bing_zh + reuters + ap + bbc（4 域，更快）
- 综合类：bing_zh + reuters + ap + bbc + youtube + fact_check（6 域）