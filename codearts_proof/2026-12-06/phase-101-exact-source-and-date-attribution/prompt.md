# Phase 101 - Prompt 记录

- 时间：2026-12-06 14:33
- 用户原始需求：
  > 你这个查的消息平台都是从哪里查的
  > 我想要继续优化 ，要显示查找到的平台和这个消息的具体时间 比如20xx。12.xx这种的 具体时间 额不是一个模糊的时间 ，并且消息来源是哪里等等的
- 目标：
  1. 如实说明上一轮回答的数据来源与检索通道（以及为何出现模糊 `[2026-12 有效]`）。
  2. 增强 GoodNews 后端 `zh_guides` / `web` 等通道从摘要/正文中提取精确发布日期（`YYYY-MM-DD`），减少 `publishedAt: null`。
  3. 升级 `@goodnews/mcp` 输出结构，为每条结果增加精确溯源字段（`platform`、`source`、`author`、`publishedDate`、`publishedTime`、`sourceCitation`），并移除可能引导模型只写模糊相对时长的表述。
  4. 同步升级 MCP 工具描述、Prompts、双宿主 `goodnews-intel/SKILL.md` 及 Antigravity 插件 `AGENTS.md`，强制要求展示「检索引擎/平台 + 具体来源 + 精确到日的具体时间（如 `2026-12-06 09:11` 或 `2026-12-05`，严禁仅写 `2026-12 有效` / `近期` 等模糊表述；无日期须如实注明 `页面未标明发布日期，核验于 YYYY-MM-DD`）」。
