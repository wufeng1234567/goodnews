# 验证记录（2026-11-17，phase-32）

命令均在 `D:\goodnews\goodnews_ts` 执行。

## 1. 提示词快照更新

改 `agent.ts` 后快照报 1 failed + 6 obsolete（按索引命名导致错位）：

```
$ pnpm exec vitest run apps/server/tests/prompts.test.ts -u --reporter=dot
 ✓ apps/server/tests/prompts.test.ts (8 tests) 18ms
  Snapshots  1 updated
 Test Files  1 passed (1)
```

## 2. 事件顺序回归断言

`function-calling.test.ts` 新增：

```ts
const textEvents = events.filter((event) => event.type === 'text_delta')
const blockIndex = events.findIndex((event) => event.type === 'ui_block')
const textIndex = events.findIndex((event) => event.type === 'text_delta')

expect(textEvents).toHaveLength(1)
expect(textEvents[0]).toMatchObject({ text: '当前模型配置已读取' })
expect(blockIndex).toBeGreaterThan(-1)
expect(textIndex).toBeGreaterThan(blockIndex)
```

断言含义：

- 工具执行不再产生 `text_delta`（长度必须为 1，且等于模型最终文本）；
- 卡片事件索引必须小于最终文本索引（卡片在正文之前）。

执行结果：

```
$ pnpm exec vitest run apps/server/tests/function-calling.test.ts --reporter=dot
 ✓ apps/server/tests/function-calling.test.ts (6 tests) 31ms
 Test Files  1 passed (1)
      Tests  6 passed (6)
```

## 3. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  22 passed (22)
      Tests  151 passed (151)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.46s
apps/web build: Done
exit=0
```

## 4. 未覆盖项（如实说明）

- 前端渲染顺序没有自动化测试（项目前端无单测），只做了 `vue-tsc` 类型检查与生产构建；
- 浏览器实际效果需人工确认；3100 由 `tsx watch` 自动重启、5173 由 Vite HMR 自动更新，无需手动重启；
- 用户当前运行的服务未被终止（遵守 AGENTS.md：不动用户在用的进程）。

## 5. 用于人工复现的输入

```
每天喝三杯咖啡能延寿十年。
```

期望顺序：

1. 用户消息
2. 工具调用折叠区（应只有 `analyze_information` 一次）
3. 信息分析卡片
4. 模型最终回复（Markdown）
## 6. 工具状态文案中文化（追加）

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  22 passed (22)
      Tests  151 passed (151)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.58s
apps/web build: Done
exit=0
```

前端运行状态条应从「正在调用 analyze_information」变为「正在分析信息来源」，工具折叠区显示中文名（悬浮可看 `analyze_information` 原名）。