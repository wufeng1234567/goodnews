# AI 交互摘要（2026-11-17）

1. 触发 `goal-prompt-builder` skill，按其 5 段式模板生成命令。
2. 项目类型自动识别为 Node / TypeScript（pnpm workspace，`apps/server` Fastify + SQLite，`apps/web` Vue3）。
3. 场景判断：P3/P4 偏「新功能（有方案但无 SDD spec）」，P5 偏「改接入点」，采用 Feature skeleton 的变体 + Refactor 的回归守卫。
4. 结合前两阶段事实确定验收基线：
   - 当前测试 126 个用例（P2 结束时）。
   - `diagnose/index.vue` 716 行，超过 `max-lines` 700，`pnpm lint` 当前非零退出。
   - `DiagnosisDomainKey` 固定 7 个值，检索式改造必须映射回这 7 个 key。
   - 官方 `/tools/search` 与 function calling 已在 P0 实测可用。
5. 输出命令时加了三条项目专属守卫：不新增依赖、`/goal` 模式不自动 commit、不改现有卡片版式。