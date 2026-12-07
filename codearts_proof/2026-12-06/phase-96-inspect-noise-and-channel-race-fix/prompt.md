# Phase 96 - Prompt 记录

- 时间：2026-12-06 04:00
- 用户原始需求：
  > ok 一起修复
- 目标：
  1. 修复 `apps/server/src/services/search/service.ts` 单通道 35s 超时与内部降级竞态导致的 `channelStats` 重复条目 Bug。
  2. 修复 `apps/server/src/services/inspect/` 对 GitHub 等英文开源项目构造 `communityNotes` 二次检索词及相关性过滤，消除无关中文下载站噪声（闭环工单 `0bce86bf-00de-4dc4-b3ab-f4e844b8b281`）。
