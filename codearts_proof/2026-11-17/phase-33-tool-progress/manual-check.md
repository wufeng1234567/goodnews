# 验证记录（2026-11-17，phase-33）

## 1. 进度上报测试

```
$ pnpm exec vitest run apps/server/tests/diagnosis-pipeline.test.ts --reporter=dot
 ✓ apps/server/tests/diagnosis-pipeline.test.ts (22 tests)
```

`progress reporting > streams stage and sub-task progress while analysing` 断言：

- 阶段文案：正在整理输入 / 正在解析消息并生成检索式 / 正在并行检索 7 个来源域（0/7）/ 正在生成观点卡片 / 正在为 7 条来源生成观点摘要 / 正在整理结论
- 子进度：`个域已返回`、`正在抓取正文（`、`专家审查中`

## 2. 真实链路进度时间线（临时测试，跑完已删除）

```
+1ms     正在整理输入
+1ms     正在解析消息并生成检索式
+3012ms  正在检索来源（1/7 个域已返回）
+3027ms  正在检索来源（2/7 个域已返回）
+3043ms  正在检索来源（3/7 个域已返回）
+3089ms  正在检索来源（4/7 个域已返回）
+3098ms  正在检索来源（5/7 个域已返回）
+3099ms  正在检索来源（6/7 个域已返回）
+3107ms  正在检索来源（7/7 个域已返回）
+3107ms  正在抓取正文
+3108ms  正在抓取正文（0/6）
+3215ms  正在抓取正文（1/6）
...
+3416ms  正在抓取正文（6/6）
+3416ms  正在生成观点卡片
+3416ms  正在为 10 条来源生成观点摘要
+11818ms 专家审查中
+11819ms 专家审查中（0/3）
+19746ms 专家审查中（1/3）
+20016ms 专家审查中（2/3）
+28627ms 专家审查中（3/3）
+28627ms 正在整理结论
[elapsed] 28630ms points 8
```

对比改造前：同样输入约 45–50s 且全程只有一条「正在分析信息来源」。

## 3. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  22 passed (22)
      Tests  152 passed (152)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.65s
apps/web build: Done
exit=0
```

## 4. 需要人工确认

- 聊天页状态条是否按上面文案逐步变化；
- 超过 3 秒是否出现 `Ns` 计数；
- 由于是 `tsx watch` + Vite HMR，刷新页面即可，无需重启。

## 5. 变更清单

```
M  apps/server/src/services/diagnosis/pipeline/{types,run,plan,search,fetch,align,review}.ts
M  apps/server/src/services/diagnosis/service.ts
M  apps/server/src/agent/{tools,runtime}.ts
M  apps/server/tests/diagnosis-pipeline.test.ts
M  apps/web/src/composables/useAgentChat.ts
M  apps/web/src/views/chat/index.vue
?? codearts_proof/2026-11-17/phase-33-tool-progress/
```

未提交 commit（`/goal` 规范）。