# Phase 13 过程记录

时间：2026-11-17

## 改动

- `apps/server/src/services/hot/service.ts`
  - 移除 `XMLParser` 与 Google News RSS。
  - 新增 `fetchToutiao()`：解析 `data[]` 的 `Title / Url / HotValue / LabelDesc`。
  - 新增 `fetchBaidu()`：解析页面内 `<!--s-data:{...}-->` 的 `cards[0].content`。
  - `fetch()`：头条热榜优先，失败或为空时切百度热搜；都失败才抛 `NETWORK_TIMEOUT`，错误消息列出各源原因。
  - 关键词过滤为空时返回实时热榜，并追加 `keyword_not_in_hot_board` 警告。
  - 单源超时 8 秒。
  - 保留原有 `hot_items` 落库逻辑。

- `apps/server/src/agent/tools.ts`
  - `fetch_hot` 的 summary 在关键词未命中热榜时补充“当前热榜暂无该关键词，已返回实时热榜”。

## 备注

- 头条热榜的链接是 `toutiao.com/trending/...`，可直接打开。
- 百度热搜作为备用，当前未触发。