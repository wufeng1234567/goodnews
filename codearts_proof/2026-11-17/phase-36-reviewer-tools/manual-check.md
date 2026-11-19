# 验证记录（2026-11-17，phase-36）

## 1. 专家调用工具用例

```
$ pnpm exec vitest run apps/server/tests/diagnosis-pipeline.test.ts --reporter=dot
 ✓ apps/server/tests/diagnosis-pipeline.test.ts (26 tests)
```

新增 `lets reviewers call search_evidence before reporting`：

- mock `completeWithTools`：首次返回 `search_evidence` 调用，收到 tool 消息后返回 findings JSON；
- 断言 `card.reviews` 长度为 3；
- 断言每位 reviewer 都有 findings（`length > 0`）；
- 断言没有 reviewer 被标 degraded。

`search_evidence` 内部走的是已 mock 的 `searchWithChain`，因此不会发起真实网络请求。

## 2. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  22 passed (22)
      Tests  157 passed (157)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.61s
apps/web build: Done
exit=0
```

## 3. 工具清单

| 工具 | 参数 | 上限 |
|---|---|---|
| `search_evidence` | `query: string` | 每位专家 2 轮，每次 5 条结果 |

## 4. 需要人工确认

- 真实分析时，专家审查耗时可能从约 25s 上升到 30-45s；
- 若某位专家频繁调用工具，可在 `review.ts` 里把 `MAX_TOOL_ROUNDS` 调回 1。

## 5. 变更清单

```
M  apps/server/src/services/llm/client.ts
M  apps/server/src/services/diagnosis/pipeline/review.ts
M  apps/server/src/services/llm/prompts/reviewer-{evidence,attribution,redteam}.ts
M  apps/server/tests/diagnosis-pipeline.test.ts
M  apps/server/tests/__snapshots__/prompts.test.ts.snap
?? codearts_proof/2026-11-17/phase-36-reviewer-tools/
```

未提交 commit（`/goal` 规范）。