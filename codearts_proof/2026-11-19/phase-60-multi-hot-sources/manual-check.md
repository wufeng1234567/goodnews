# 验证记录（2026-11-19，phase-60）

## 1. 渠道探测（真实请求）

```
BILIBILI  https://s.search.bilibili.com/main/hotword
  -> 200, {"code":0,"list":[...10 条...]}

DOUYIN    https://www.douyin.com/aweme/v1/web/hot/search/list/
  -> 200, size_download=0   （需要签名/Cookie，不可用）

BAIDU     https://top.baidu.com/board?tab=realtime
  -> 200, size_download=299721
```

## 2. 多源合并（真实 Agent 会话）

输入：「今天有哪些热点？列出前几条并标注来源。」

```
TOOLS ["fetch_hot"]

CARDS [
 {
  "keyword": "今日热点",
  "total": 10,
  "sources": { "今日头条热榜": 4, "百度热搜": 3, "B站热搜": 3 },
  "sample": [
    "今日头条热榜 | 习近平主持中俄美元首会晤",
    "百度热搜 | 习近平对老龄工作作出重要指示",
    "今日头条热榜 | 中俄美元首和平宣言",
    "百度热搜 | 中俄美元首会晤",
    "B站热搜 | APEC领导人宣言",
    "今日头条热榜 | 期待中国方案引领亚太合作"
  ]
 }
]
```

对比修复前：4 次 `fetch_hot`、全部时政、只有一个来源。

## 3. 单元测试

```
$ pnpm exec vitest run apps/server/tests/hot.test.ts
✓ apps/server/tests/hot.test.ts (14 tests)

$ pnpm exec vitest run
Test Files  36 passed (36)
     Tests  247 passed (247)
```

新增用例：

```
✓ bilibili hot words > maps the hot word list
✓ bilibili hot words > ignores entries without a title
✓ merge helpers > alternates sources so the first one does not take every slot
✓ merge helpers > drops duplicate titles across sources
✓ filterHotItems > treats generic words as no keyword
✓ filterHotItems > strips the generic suffix but keeps the real topic
```

## 4. Lint

```
$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

两条为既有 warning。

## 5. 构建

```
$ pnpm build
apps/web build: ✓ built in 3.08s
apps/web build: Done
```

## 6. 已知缺口

- 抖音热榜未接入：web 接口需要 `a_bogus` 签名与 Cookie，纯 HTTP 返回空 body；
- 各源热度口径不同，未做统一热度排序，采用交错展示。