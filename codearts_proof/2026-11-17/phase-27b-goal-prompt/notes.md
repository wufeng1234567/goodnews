# 设计与取舍（2026-11-17）

## 为什么不用纯 Feature skeleton

Feature skeleton 假设存在 SDD spec（proposal/design/tasks）。本项目只有 `codearts_proof/2026-11-17/phase-26-info-analysis-pipeline-plan/notes.md` 里的方案，所以：

- 保留「First action 读文件 + 报数量」，但去掉「等确认」，因为用户要的是可连续执行的目标日任务。
- 验收项改成「文件存在 + 命令退出码 + 真实链路输出」，而不是 SHALL 1:1 映射。

## 三个容易写空的验收项怎么变实

| 容易空写的说法 | 改成 |
|---|---|
| 缓存接上了 | `rg "getCache|setCache" apps/server/src` 至少 2 处，TTL 为常量 |
| capabilities 暴露检索能力 | `api.test.ts` 断言 `search.providers` 与 `search.activeProvider` |
| 前端展示审查结论 | `index.vue` 行数 < 700（同时把既有 lint error 修掉） |

## 为什么保留「不改现有卡片版式」

用户对文案/版式改动极敏感（只换字不改字号），前端只允许追加折叠区，且必须复用既有的 `CollapsibleCard`（header sticky）。

## 为什么写「不新增依赖」

`@mozilla/readability`、`linkedom` 已经在 dependencies 里但零调用，正文提取仍用正则。P3 若要用可以直接用现成依赖，避免 `pnpm add` 触发环境变动。

## 为什么写「不自动 commit」

用户既有约定：`/goal` 模式不自动提交，每个阶段可回滚由用户自己掌握节奏。