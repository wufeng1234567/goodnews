# Phase 13 AI 交互记录

时间：2026-11-17

## 定位

- 原实现使用 `https://news.google.com/rss/search`，当前网络 `fetch failed`，直接抛 `NETWORK_TIMEOUT`。
- 实测三个国内可达源：
  - `https://cn.bing.com/news/search?format=rss` 返回 200，但实际是 HTML（RSS 参数被忽略），不能按 RSS 解析。
  - `https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc` 返回 JSON，`data[]` 50 条，字段含 `Title / Url / HotValue / LabelDesc`。
  - `https://top.baidu.com/board?tab=realtime` 返回 200，页面内含 `<!--s-data:{...}-->` JSON。

## 方案

- 主源：今日头条热榜 JSON。
- 备用：百度热搜页面内 JSON。
- 移除 Google News RSS（不可达且会白等 15 秒）。
- 单源超时 8 秒。
- 有关键词时先过滤标题/摘要；过滤为空则返回实时热榜，并写入 `keyword_not_in_hot_board` 警告，避免用户以为搜到了关键词结果。

## 取舍

- 不再依赖海外 RSS，优先保证“能返回结果”。
- 不伪造关键词命中：明确提示“当前热榜暂无该关键词，已返回实时热榜”。