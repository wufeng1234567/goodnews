# Phase 0 手动验证清单

时间：2026-11-16
适用对象：用户在本机 `D:\goodnews` 下的探查确认。

## 1. 确认旧项目未被修改

```bat
cd /d D:\goodnews\goodnews_python
git status --short
```

预期：无输出（或仅显示与本任务无关的既有改动）。本次重构只读旧项目。

## 2. 确认新项目目录

```bat
dir D:\goodnews\goodnews_ts
```

预期：可见 `codearts_proof\`、`.gitignore`、`README.md`，以及初始化后的 `.git\`。

## 3. 查看 Phase 0 记录

依次打开：

- `goodnews_ts\codearts_proof\README.md`
- `goodnews_ts\codearts_proof\2026-11-16\phase-00-audit\plan.md`
- `goodnews_ts\codearts_proof\2026-11-16\phase-00-audit\notes.md`

重点核对第 4 节“旧功能—新实现—保留/降级/删除”表是否符合你的预期，尤其是：

- 图谱 → 默认关闭（SQLite 可选模块）
- 平台登录态 → 手动导入 Cookie（不引入 Playwright）
- 抖音 → Phase 3 spike，可能降级
- 旧历史数据 → 不迁移

## 4. 确认提交可回滚

```bat
cd /d D:\goodnews\goodnews_ts
git log --oneline
git show --stat HEAD
```

预期：可见 Phase 0 提交，仅包含 `codearts_proof/`、`.gitignore`、`README.md`。

## 5. 确认 .env 状态（Phase 5 前需补齐）

```bat
if exist D:\goodnews\goodnews_ts\.env (echo EXISTS) else (echo MISSING)
```

预期当前为 `MISSING`。Phase 0–4 不需要它；Phase 5 推送前请填入：

- `GITEE_TOKEN`（仅推送用）
- `DEEPSEEK_API_KEY`（模型调用与连接测试用）

请勿把这两个值发到对话里。

## 6. 确认后如何继续

回复“Phase 0 通过”，我将进入 Phase 1（工程骨架）：

- pnpm workspace + TS strict 基线
- ESLint / Prettier / vitest 配置
- `packages/contracts`、`apps/server`、`apps/web` 目录骨架
- 跑通 typecheck / lint / test / build 空链路

## 已知问题

- 无。Phase 0 不产生可运行代码。