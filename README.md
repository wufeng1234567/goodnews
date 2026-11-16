# goodnews_ts

goodnews 的 Node.js / TypeScript 重构版本。面向个人用户的信息获取与信息质量评估工作台。

> 不是“真假鉴定器”。系统帮助用户获取内容、评论、热点与相关来源，并按固定、可解释的
> 多维标准生成信息质量报告，最后支持导出与回放。

## 当前状态

Phase 0（审计与方案）已完成，Phase 1 起开始编码。过程记录见 [codearts_proof](codearts_proof/README.md)。

## 目标形态

- 双入口：手动 UI（页面/抽屉）+ Agent 工具，复用同一套业务服务。
- 单进程服务：Fastify + SQLite（WAL）+ FTS5，默认绑定 `127.0.0.1`。
- 前端：Vue 3 + Vite + TypeScript + Pinia，聊天式主页 + 手动工具页。
- Agent：自研轻量 tool loop，Prompt 模块化并按需加载。
- 导出：xlsx / md / txt。
- 无 PostgreSQL / Redis / Neo4j / Docker 运行时依赖。

## 目录规划

```text
goodnews_ts/
  apps/
    server/        # Fastify 服务：路由、服务、采集器、Agent、导出
    web/           # Vue 3 前端
  packages/
    contracts/     # zod 契约与共享类型
  codearts_proof/  # 阶段过程记录（计划、自检、Review、手动验证）
  docs/            # 架构与使用文档
```

## 旧版说明

- 旧版源码保留在 `D:\goodnews\goodnews_python`，只读参考，不参与新版本运行。
- **旧历史数据不迁移**：旧库为 PostgreSQL，且评价模型与新版本（6 维信息质量评价）不同构。

## 开发命令（Phase 1 起可用）

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## 安全

- 所有密钥只放 `.env` 或服务端本地配置，`.env` 已被 `.gitignore` 排除。
- 日志脱敏，不记录 Cookie、API Key、评论正文。
- 服务默认仅监听本机回环地址。