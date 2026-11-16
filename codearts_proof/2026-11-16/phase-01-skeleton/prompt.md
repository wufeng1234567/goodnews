# Phase 1 关键 Prompt / 执行约束

时间：2026-11-16
角色：执行代理（Phase 1 工程骨架）

## 本阶段输入约束

> 只做工程骨架：pnpm workspace、TS strict、Fastify 空服务、Vue 骨架、
> lint/test/build 基线。不写业务逻辑、不接数据库、不做采集与 Agent。

- Node 22.19+，pnpm workspace，TypeScript strict。
- 后端 Fastify 5，默认绑定 127.0.0.1，不提供 HOST 配置项。
- 前端 Vue 3 + Vite + TS + Pinia，样式走 `src/styles/` tokens + scoped。
- ESLint `max-lines: 700` 为 error。
- 依赖策略：质量优先、四级管理；原生模块需 pnpm 构建白名单。
- 不提交 node_modules / dist / .env / 日志。

## 实现顺序（实际执行）

1. 根配置：package.json、pnpm-workspace.yaml、tsconfig.base.json、eslint、prettier、vitest。
2. `packages/contracts`：错误码、health、capabilities 的 zod schema。
3. `apps/server`：env 校验、安全插件（Host/Origin/Sec-Fetch-Site）、错误处理、健康检查、启动与优雅退出、3 个测试文件。
4. `apps/web`：Vite + Vue + Pinia 骨架、tokens/base 样式、占位页。
5. `.env.example`（只列变量名）。
6. 安装依赖 → typecheck → lint → test → build → 真实启动验证。

## 本阶段不做的

- 数据库、migration、FTS5（Phase 2）。
- 采集器、任务队列、导出（Phase 3）。
- Agent runtime、SSE、生成式 UI（Phase 4）。
- 生产静态托管（Phase 5）。
