# 验证记录（2026-11-19，phase-56）

## 1. 类型检查

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

## 2. 单元测试

```
$ pnpm exec vitest run
Test Files  33 passed (33)
     Tests  221 passed (221)
```

新增用例：

```
✓ filterRelevantHits > drops dictionary and color-chart pages
✓ filterRelevantHits > keeps pages that share a Chinese bigram with the query
✓ filterRelevantHits > enforces site rules when the query carries them
✓ filterRelevantHits > keeps every non-dictionary hit when the query has no Chinese bigram
✓ agent session delete > deletes a session and its messages
✓ agent session delete > returns 404 for an unknown session
```

## 3. Lint

```
$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

两条为改动前已存在的 warning（`CollapsibleCard.vue`、`MarkdownBody.vue`）。

## 4. 构建

```
$ pnpm build
apps/web build: ✓ built in 2.78s
apps/web build: Done
```

产物校验：

```
$ grep -rl "复制会话 ID" apps/web/dist/assets/*.js
apps/web/dist/assets/index-DcuQlDta.js
```

## 5. 行为核对

| 场景 | 结果 |
|---|---|
| 兜底检索返回「蓝」字释义页 | 被域名黑名单 + 2-gram 过滤 |
| query 带 `site:moe.gov.cn` | 只保留 moe.gov.cn 结果 |
| 多 claim 证据归属 | 按 `claimIndex` 指向对应 claim |
| 审查意见含 `relation=unknown` | 替换为「系统没有判断它支持还是反驳」 |
| 同类无关来源逐条上报 | 合并为一条「本次有 N 条来源与问题无关」 |
| 热榜关键词未命中 | 显示空态，不展示无关条目 |
| 右键会话 → 复制会话 ID | 写入剪贴板并提示 |
| 右键会话 → 删除会话 | 二次确认后删除，级联清空消息 |