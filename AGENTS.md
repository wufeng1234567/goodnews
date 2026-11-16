# AGENTS.md

## 0. 每次任务先做（强制）

本仓库要提交「华为云码道使用证明材料」。**任何任务**（开发、重构、排错、调研、文档）都必须更新 `codearts_proof/`，未更新记录视为任务未完成。

- 记录目录：`codearts_proof/<YYYY-MM-DD>/<phase-XX-任务名>/`
- 至少包含 4 个文件：
  - `prompt.md`：用户原始需求 / Prompt 关键句 + 时间
  - `ai-log.md`：AI 交互摘要（关键提问、AI 给出的方案与结论）
  - `notes.md`：代码生成 / 重构 / 排错过程（改了哪些文件、为什么、踩坑与修复）
  - `manual-check.md`：验证命令与结果（真实输出摘要，不写臆测）
- 任务开始就建目录，过程中随手追加，结束前补全；`git commit` 前确认记录已更新。
- 截图放 `screenshots/`，并在 `ai-log.md` 登记文件名与说明；截图必须打码。
- 禁止写入真实 API Key、Cookie、账号隐私、未打码截图。

> 该目录既是工程日志，也是华为云码道使用证明材料：优先保留真实的 AI 对话 / Prompt 与迭代过程，不要事后编造。

## 1. 常用命令

- 校验：`pnpm typecheck` / `pnpm lint` / `pnpm build`
- 开发服务：`start-dev.bat`（后端 3100、前端 5173）
- 不要终止 3000 端口上用户正在使用的进程。