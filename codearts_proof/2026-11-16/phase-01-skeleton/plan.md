# Phase 1 计划：工程骨架

时间：2026-11-16
状态：实现与自检完成，待子代理 Review

## 目标

1. pnpm workspace 三包可解析，TS strict 生效。
2. Fastify 空服务可启动，`/api/v1/health` 返回契约结构。
3. 安全底线生效：Host 白名单、写操作 Origin 校验、`Sec-Fetch-Site`。
4. 前端 Vue 骨架可构建，样式走 tokens。
5. typecheck / lint / test / build 全绿。

## 任务清单

| #   | 任务                                           | 状态 | 证据                                                        |
| --- | ---------------------------------------------- | ---- | ----------------------------------------------------------- |
| 1   | 根 workspace 配置                              | 完成 | `package.json`、`pnpm-workspace.yaml`、`tsconfig.base.json` |
| 2   | ESLint flat + max-lines 700                    | 完成 | `eslint.config.js`                                          |
| 3   | Prettier / vitest 配置                         | 完成 | `prettier.config.js`、`vitest.config.ts`                    |
| 4   | contracts 包（错误码 / health / capabilities） | 完成 | `packages/contracts/src/*`                                  |
| 5   | server env 校验                                | 完成 | `apps/server/src/config/env.ts`                             |
| 6   | 安全插件                                       | 完成 | `apps/server/src/plugins/security.ts`                       |
| 7   | 错误处理插件                                   | 完成 | `apps/server/src/plugins/error-handler.ts`                  |
| 8   | 健康检查路由                                   | 完成 | `apps/server/src/api/routes/health.ts`                      |
| 9   | 启动与优雅退出                                 | 完成 | `apps/server/src/main.ts`                                   |
| 10  | web 骨架与样式 tokens                          | 完成 | `apps/web/src/*`                                            |
| 11  | `.env.example`                                 | 完成 | 只含变量名                                                  |
| 12  | 依赖安装（含构建白名单）                       | 完成 | `pnpm-workspace.yaml`                                       |
| 13  | typecheck / lint / test / build                | 完成 | notes 第 5 节                                               |
| 14  | 运行时验证（health + 安全）                    | 完成 | notes 第 6 节                                               |
| 15  | 子代理 Review                                  | 完成 | `review/2026-11-16_1730_phase1-review.md`                   |
| 16  | 修复 Review P0/P1                              | 完成 | 6 项 P1 已修，见 notes 第 7 节                              |

## 验收标准

- [x] `pnpm typecheck` 三包通过（含 tests）。
- [x] `pnpm lint` 0 error 0 warning。
- [x] `pnpm format:check` 通过。
- [x] `pnpm test` 21 个用例通过。
- [x] `pnpm build` 三包产物生成。
- [x] 真实启动后 `/api/v1/health` 返回 200。
- [x] 非法 Host / 缺失 Origin / null Origin / 跨站 Origin 返回 403；IPv6 与大小写 Host 返回 200。
- [x] 子代理 Review 无未解决 P0/P1。

## Gate 记录

| Gate   | 结果                    | 证据                                      |
| ------ | ----------------------- | ----------------------------------------- |
| A 实现 | 完成                    | 本目录                                    |
| B 自检 | 完成                    | notes 第 5、6 节                          |
| C 评审 | 完成：无 P0，6 项 P1    | `review/2026-11-16_1730_phase1-review.md` |
| D 修复 | 完成：6 项 P1 + 8 项 P2 | notes 第 7 节                             |
| E 提交 | 待执行                  | —                                         |
