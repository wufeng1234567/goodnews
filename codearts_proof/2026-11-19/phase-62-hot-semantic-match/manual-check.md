# 验证记录（2026-11-19，phase-62）

## 1. 分类榜探测

```
头条 hot-board?category=tech  -> 与默认榜完全相同（参数无效）
百度 top.baidu.com/board?tab=tech -> 302（无该分类）
B站 hotword -> 只有综合热词
```

## 2. 真实会话（修复后）

输入：「今天都有什么科技热点，帮我找找来源原文。」

```
FETCH_HOT [
 "热榜里有 1 条属于「科技」的话题（按内容判断，不要求标题含关键词）",
 "热榜里有 2 条属于「人工智能」的话题（按内容判断，不要求标题含关键词）"
]

CARDS [
 {
  "keyword": "科技",
  "warnings": ["semantic_match"],
  "total": 1,
  "sample": ["今日头条热榜 | 特斯拉将继续提高在华产量"]
 },
 {
  "keyword": "人工智能",
  "warnings": ["semantic_match"],
  "total": 2,
  "sample": [
    "今日头条热榜 | 官方辟谣要求基金公司上报AI敞口",
    "百度热搜 | “监管要求上报基金AI敞口”不实"
  ]
 }
]
```

关键点：第一条命中的标题里没有「科技」，是按内容判断出来的。

## 3. 单元测试

```
$ pnpm exec vitest run apps/server/tests/hot.test.ts
✓ apps/server/tests/hot.test.ts (19 tests)

$ pnpm exec vitest run
Test Files  36 passed (36)
     Tests  252 passed (252)
```

新增用例：

```
✓ semanticFilter > picks items by meaning even when the title has no keyword
✓ semanticFilter > drops out-of-range indexes
✓ semanticFilter > returns null when the model has no key
✓ fetch_hot semantic path > falls back to content matching when the keyword is absent
✓ fetch_hot semantic path > reports a miss when neither literal nor semantic matching finds anything
```

## 4. 类型检查 / Lint / 构建

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)

$ pnpm build
apps/web build: ✓ built in 3.07s
apps/web build: Done
```

## 5. 行为矩阵

| 场景 | 行为 |
|---|---|
| 标题含关键词 | 字面命中，不调用 LLM |
| 标题不含关键词、内容相关 | LLM 语义命中，summary 标注「按内容判断」 |
| 字面与语义都无 | 明确提示「当前热搜没有相关内容」 |
| 模型无 Key | 只做字面匹配，不报错 |
| LLM 超时或输出不可解析 | 回退为「未命中」，不抛错 |