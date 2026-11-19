# 需求（2026-11-17）

用户：

> 给一个目标日任务提示词 给我 然后我自己/goal

即：把 P3–P5 的改造整理成一条可直接粘贴的 `/goal` 命令，由用户自行执行，不由本轮 AI 执行。

## 范围

- 不修改任何业务代码。
- 产出物是一段 5 段式 `/goal` 命令：Objective / Scope / Constraints / Done when / Stop if。
- 命令需覆盖 P3（SearchProvider + LLM 检索式 + 缓存 + capabilities）、P4（三路专家审查）、P5（Agent 工具 + 前端折叠区）。