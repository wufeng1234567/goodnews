# goodnews_ts

goodnews 的 Node.js / TypeScript 重构版本。面向个人用户的信息获取与信息质量评估工作台。

> 不是“真假鉴定器”。系统帮助用户获取内容、评论、热点与相关来源，并按固定、可解释的
> 多维标准生成信息质量报告，最后支持导出与回放。

## 当前状态

Phase 0–5 已完成：审计与方案、工程骨架、SQLite 数据层与评价引擎、采集与导出、
Agent 与生成式 UI、生产托管与一键启动。`pnpm typecheck / lint / test / build` 全绿，
63 个测试通过。过程记录见 [codearts_proof](codearts_proof/README.md)，后端设计见
[docs/backend-plan.md](docs/backend-plan.md)。

## 一键启动

- 桌面快捷方式：`goodnews.lnk`（图标为 goodnews.ico）。
- 等价命令行：双击项目根目录的 `start-goodnews.bat`。
- 首次启动会自动安装依赖并构建，之后直接启动并打开 `http://127.0.0.1:18600`。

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
  codearts_proof/  # 阶段过程记录
  docs/            # 架构与使用文档
```

## 平台能力（按可用性验收）

| 平台     | 详情               | 一级评论 | 楼中楼   | 登录       | 可选浏览器 |
| -------- | ------------------ | -------- | -------- | ---------- | ---------- |
| Bilibili | 公开 API           | 公开 API | 公开 API | 深翻页需要 | 不需要     |
| 抖音     | 需签名 + 登录      | 匿名可采 | 需登录   | 部分需要   | 不需要     |
| 小红书   | 需页面上下文或签名 | 同左     | 同左     | 必须       | 可能需要   |

## 可选依赖：小红书采集

小红书优先评估“纯算签名”路线（**未验证，Phase 3 spike gate**：连续 3 次成功前
不承诺“无需浏览器”）；若该路线不可行，采集能力依赖可选组件 Playwright：

- `playwright` 放在 `optionalDependencies`，**默认不安装**。
- 未安装时调用小红书采集返回 `CAPABILITY_UNAVAILABLE`，并给出安装指引，不会伪造成功。
- 安装方式与浏览器数据目录说明将在 Phase 3 补齐；数据目录位于 `data/browser-profiles/xhs`（已 gitignore）。
- 双入口一致性验收按“当前可用能力”执行。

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
- 平台登录态加密存于本地 SQLite，不写入日志与仓库。
- 日志脱敏，不记录 Cookie、API Key、评论正文（快照持久化属预期行为，与日志区分）。
- 服务默认仅监听本机回环地址。
