# 验证记录（2026-11-17，phase-35）

## 1. 流式审查测试

```
$ pnpm exec vitest run apps/server/tests/diagnosis-pipeline.test.ts apps/server/tests/function-calling.test.ts --reporter=dot
 ✓ apps/server/tests/diagnosis-pipeline.test.ts (25 tests)
 ✓ apps/server/tests/function-calling.test.ts (7 tests)
 Test Files  2 passed (2)
      Tests  32 passed (32)
```

关键用例：

- `emits each review as soon as it finishes`：断言 onReview 收到 evidence / attribution / redteam 三次；
- `forwards each reviewer result as a review_card block`：断言事件流出现 `ui_block` 且 `block.type === 'review_card'`。

## 2. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  22 passed (22)
      Tests  156 passed (156)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.73s
apps/web build: Done
exit=0
```

## 3. 需要人工确认

- 聊天里分析过程中应依次出现三张「专家审查 · xxx」卡片，默认折叠，点击展开可见意见；
- 每张观点卡右侧应出现「自查」链接，点击打开 Bing 搜索该观点摘要；
- 诊断页底部标题应为「自查清单」。

## 4. 变更清单

```
M  apps/server/src/services/diagnosis/pipeline/{types,run,review}.ts
M  apps/server/src/agent/{tools,runtime,events}.ts
M  apps/server/tests/{diagnosis-pipeline,function-calling}.test.ts
M  apps/web/src/types/agent.ts
M  apps/web/src/views/chat/components/BlockRenderer.vue
M  apps/web/src/views/diagnose/components/PointCard.vue
M  apps/web/src/views/diagnose/index.vue
?? codearts_proof/2026-11-17/phase-35-review-stream-self-check/
```

未提交 commit（`/goal` 规范）。