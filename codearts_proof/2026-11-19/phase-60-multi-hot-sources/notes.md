# 实现记录（2026-11-19，phase-60）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/server/src/services/hot/service.ts` | 新增 B 站抓取 `fetchBilibili` / `parseBilibiliItems`；`interleave` 交错多源；`dedupeByTitle` 去重；`normalizeHotKeyword` 剥离泛词；`fetch` 改为三源并行 |
| `apps/web/src/views/chat/components/BlockRenderer.vue` | 来源不全时显示「部分来源这次没有获取到」；不再把任意 warning 当成「链接未解析」 |
| `apps/server/tests/hot.test.ts` | 新增 6 条：B站解析 2、交错 1、去重 1、泛词 2 |

## 二、关键设计

### 为什么不按热度统一排序

三个源的热度口径不同（头条 HotValue、百度 hotScore、B站 heat_score），直接比较没有意义，反而会让某一个源垄断前几名。交错展示更能体现「多源」，用户也能一眼看出同一事件在不同平台的热度差异。

### 为什么去重只按标题

跨源同一事件标题通常完全一致或只差标点；按标题归一化去重足够，且不会误合并不同事件。更复杂的语义去重会引入额外模型调用，收益不明显。

### 为什么保留 `hot_source_partial`

单源失败是常态（接口抖动、风控）。静默失败会让用户以为「今天只有头条」，明确提示「部分来源没有获取到」更诚实。

## 三、坑与修复

1. **泛词导致全量变 0 条**
   - 模型把「今天有什么热点」解析成关键词「热点」或「今日热点」；
   - 过滤后一条不剩，模型还会换词重试；
   - 新增 `normalizeHotKeyword`，剥离泛词与虚词后为空就返回全量。
2. **前端把所有 warning 当成链接问题**
   - 原逻辑 `warnings.length > 0` 就显示「部分链接未解析为源站」；
   - 新增 `hot_source_partial` 后会在正常情况下误报；
   - 改为只在 `hot_source_partial` 时显示「部分来源这次没有获取到」。
3. **抖音接口不可用**
   - `aweme/v1/web/hot/search/list/` 返回 200 但 body 为空；
   - 需要签名与 Cookie，本轮不接，记录为已知缺口。

## 四、验证

- 单元测试：`hot.test.ts` 14 条通过；全量 36 个文件 / 247 条用例通过；
- 端到端：「今天有哪些热点？」→ 1 次 `fetch_hot`，返回 10 条，其中头条 4 条、百度 3 条、B站 3 条，交错展示。