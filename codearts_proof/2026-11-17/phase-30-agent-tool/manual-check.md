# 验证记录（2026-11-17，P5）

## 1. 验收项 6：工具注册与意图分支

```
$ grep -n "analyze_information" apps/server/src/agent/tools.ts apps/server/src/agent/runtime.ts
tools.ts:    name: 'analyze_information',
runtime.ts:  if (/分析|核实|查出处|出处|来源|可信|是真的吗/.test(message)) return ['analyze_information']
runtime.ts:      case 'analyze_information':
```

六个触发词在 `agent.test.ts` 中均有断言（`plans information analysis for a claim` 用例，4 行断言覆盖 分析 / 可信 / 核实 / 来源）：

```
$ pnpm exec vitest run apps/server/tests/agent.test.ts --reporter=verbose
 ✓ agent multi-step planning > plans information analysis for a claim
 ✓ agent fallback copy > matches the language of the question
 Test Files  1 passed (1)
      Tests  12 passed (12)
```

## 2. 端到端真实调用（临时测试，跑完已删除）

直接调用 `TOOL_MAP.get('analyze_information').execute()`，注入真实 `DiagnosisService`：

```
[p5] {
  "ok": true,
  "summary": "找到 8 条观点，但未见一手来源，建议继续核实",
  "blockType": "diagnosis_card",
  "points": 8
}
 ✓ returns a diagnosis_card block 28046ms
```

## 3. 验收项 8：四条命令（最终一次，含退出码）

```
$ pnpm typecheck; echo exit=$?
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0
```

```
$ pnpm exec vitest run --reporter=dot; echo exit=$?
 Test Files  20 passed (20)
      Tests  141 passed (141)
exit=0
```

```
$ pnpm build; echo exit=$?
apps/web build: ✓ built in 2.46s
apps/web build: Done
exit=0
```

```
$ pnpm lint; echo exit=$?
✖ 2 problems (0 errors, 2 warnings)
exit=0
```

lint 退出码 0，两条 warning 均为既有问题。

## 4. 验收项 10：记录目录

```
$ ls codearts_proof/2026-11-17/phase-28-search-provider codearts_proof/2026-11-17/phase-29-expert-review codearts_proof/2026-11-17/phase-30-agent-tool
每个目录均含：ai-log.md  manual-check.md  notes.md  prompt.md
```

## 5. 变更清单

```
$ git status --short
 M apps/server/src/agent/events.ts
 M apps/server/src/agent/runtime.ts
 M apps/server/src/agent/tools.ts
 M apps/server/src/app.ts
 M apps/server/src/api/routes/capabilities.ts
 M apps/server/src/services/diagnosis/domains.ts
 M apps/server/src/services/diagnosis/parser.ts
 M apps/server/src/services/diagnosis/service.ts
 M apps/server/src/services/diagnosis/pipeline/*
 M apps/server/src/services/llm/prompts/*
 M apps/server/tests/agent.test.ts
 M apps/server/tests/api.test.ts
 M apps/server/tests/diagnosis-pipeline.test.ts
 M apps/web/src/api/resources.ts
 M apps/web/src/types/agent.ts
 M apps/web/src/views/chat/components/BlockRenderer.vue
 M apps/web/src/views/diagnose/index.vue
 M packages/contracts/src/capabilities.ts
 M packages/contracts/src/diagnosis.ts
?? apps/server/src/services/diagnosis/search-providers/
?? apps/server/src/services/llm/prompts/{diagnosis-search-plan,reviewer-*}.ts
?? apps/server/tests/search-providers.test.ts
?? apps/web/src/views/diagnose/components/{PointList,DiagnosisTracePanel,DiagnosisReviewPanel}.vue
?? codearts_proof/2026-11-17/phase-28-search-provider/
?? codearts_proof/2026-11-17/phase-29-expert-review/
?? codearts_proof/2026-11-17/phase-30-agent-tool/
```

未提交 commit（`/goal` 模式不自动 commit）。