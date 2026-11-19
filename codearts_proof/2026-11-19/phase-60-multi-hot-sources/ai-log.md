# 交互摘要（2026-11-19，phase-60）

## 三个渠道的实测结果

| 渠道 | 接口 | 结果 | 结论 |
|---|---|---|---|
| 百度热搜 | `https://top.baidu.com/board?tab=realtime` | 200，299KB HTML，内嵌 `<!--s-data:...-->` | 可直接用，已有解析器 |
| B站热搜 | `https://s.search.bilibili.com/main/hotword` | 200，JSON，`list[].keyword/show_name/heat_score` | 可直接用，无需登录 |
| 抖音热榜 | `https://www.douyin.com/aweme/v1/web/hot/search/list/` | 200 但响应体 0 字节 | 需要 `a_bogus` 签名与 Cookie，纯 HTTP 不可用 |

因此本轮接入 **头条 + 百度 + B站**，抖音不接，避免用半成品接口假装支持。

## 实现要点

### 并行而不是兜底

原来只有头条失败时才用百度。现在三个源 `Promise.allSettled` 并行，单源失败只记 `hot_source_partial` 警告，不影响其他源。

### 交错而不是拼接

如果按「头条 20 条 + 百度 20 条 + B站 20 条」拼接，`limit` 一旦是 10，后两个源永远看不到。改成 round-robin 交错：

```
头条1 → 百度1 → B站1 → 头条2 → 百度2 → B站2 ...
```

再按标题去重（去空白、转小写），避免同一事件在三家重复出现。

### 泛词剥离

用户问「今天有什么热点」时，模型传来的关键词可能是「热点」「今日热点」「热搜」。这些词在热榜标题里当然不存在，如果直接过滤会返回 0 条。

新增 `normalizeHotKeyword`：剥离「热点/热搜/热榜/今天/今日/最近/有什么」以及「的了吗呢」这类虚词；剥离后为空则视为「不指定关键词」，返回全量各源榜单；剩下「科技」这类真实主题才继续过滤。

### B站链接

B 站接口只给热词，不给原文 URL。统一构造站内搜索页：

```
https://search.bilibili.com/all?keyword={encodeURIComponent(title)}
```

## 抖音为什么不做

抖音的 web 热榜接口依赖 `a_bogus` 签名与登录 Cookie，直接请求返回空 body。要接就得引入签名算法或浏览器上下文，成本高、稳定性差。本轮明确不做，也不编造「已支持」。