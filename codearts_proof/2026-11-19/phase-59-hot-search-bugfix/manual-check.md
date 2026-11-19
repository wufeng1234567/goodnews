# 验证记录（2026-11-19，phase-59）

## 1. 修复前（会话 30daf3f9 的真实事件流）

```
fetch_hot 科技      -> 找到 20 条热点（当前热榜暂无该关键词，已返回实时热榜）
fetch_hot 人工智能  -> 找到 10 条热点（同上）
fetch_hot 芯片      -> 找到 10 条热点（同上）
fetch_hot 手机      -> 找到 10 条热点（同上）

hot_list keyword=科技 items=20 warnings=["keyword_not_in_hot_board"]
  - 习近平主持中俄美元首会晤
  - 中俄美元首和平宣言
  - 期待中国方案引领亚太合作
```

模型最终回复：「我查了『科技』『人工智能』『芯片』『手机』几个关键词……三次返回的都是同一份实时热榜」——实际调用了 4 次。

## 2. 修复后（同一问题的真实事件流）

```
fetch_hot ok=true :: 当前热搜没有与「科技」相关的内容；不要换关键词重复查询，直接告诉用户热榜没有该话题
fetch_hot ok=true :: 找到 1 条与「AI」相关的热搜
analyze_information ok=true :: 找到 6 条相关材料，但没有官方原文，建议继续核对

hot_list keyword=科技 items=0 warnings=["keyword_not_in_hot_board"]
hot_list keyword=AI   items=1 warnings=[]
```

命中的链接（已清洗）：

```
https://www.toutiao.com/trending/7709362078125195290/
```

## 3. 单元测试

```
$ pnpm exec vitest run apps/server/tests/hot.test.ts
✓ apps/server/tests/hot.test.ts (8 tests)

$ pnpm exec vitest run
Test Files  36 passed (36)
     Tests  241 passed (241)
```

新增用例：

```
✓ filterHotItems > keeps only matching items
✓ filterHotItems > returns an empty list instead of the whole board when nothing matches
✓ filterHotItems > returns the whole board when the keyword is empty
✓ filterHotItems > requires every term to appear when the keyword has several words
✓ cleanHotUrl > drops tracking parameters from toutiao trending links
✓ cleanHotUrl > keeps other links but removes tracking parameters
✓ fetch_hot tool > tells the model not to retry when the keyword is not on the board
✓ fetch_hot tool > reports the matched count when the keyword hits
```

## 4. Lint

```
$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

两条为既有 warning（`CollapsibleCard.vue`、`MarkdownBody.vue`）。

## 5. 构建

```
$ pnpm build
apps/web build: ✓ built in 3.43s
apps/web build: Done
```

## 6. 结论

| 现象 | 修复前 | 修复后 |
|---|---|---|
| 未命中时返回条数 | 20 条无关时政 | 0 条 |
| fetch_hot 调用次数 | 4 次 | 2 次（1 次未命中 + 1 次近义词命中） |
| 卡片内容 | 4 张相同时政榜单 | 1 张空态 + 1 张有效 |
| 链接 | 1000+ 字符，带追踪参数 | 干净的 trending 短链 |
| summary | 「找到 20 条」但内容无关 | 明确「没有相关内容，不要换词」 |