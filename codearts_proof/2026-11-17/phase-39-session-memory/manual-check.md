# 验证记录（2026-11-17，phase-39）

## 1. 单元测试

```
$ pnpm exec vitest run apps/server/tests/session-memory.test.ts --reporter=verbose
 ✓ session memory > passes prior turns back to the model in the same session
 ✓ session memory > keeps sessions isolated from each other

 Test Files  1 passed (1)
      Tests  2 passed (2)
```

第一条断言第二轮的 messages 角色序列为：

```
['system', 'user', 'assistant', 'user']
```

且内容分别为：第一条问题、第一轮回答、本轮追问。

## 2. 真实模型验证（临时脚本，跑完已删除）

同一会话两轮：

```
用户1：请记住一个数字：42。只回复“记住了”。
用户2：我刚才让你记住的数字是多少？
回复：42
```

耗时约 2 秒，说明上下文确实传给了模型。

## 3. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  24 passed (24)
      Tests  168 passed (168)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.57s
apps/web build: Done
exit=0
```

## 4. 需要人工确认

- 连续问两轮，第二轮应能引用第一轮内容；
- 新建会话（点「新会话」）后，不应再记得上一个会话；
- 旧数据库首次启动会自动执行迁移 v5，无需手动操作。

## 5. 变更清单

```
M  apps/server/src/infra/db/migrations.ts
M  apps/server/src/agent/runtime.ts
?? apps/server/tests/session-memory.test.ts
?? codearts_proof/2026-11-17/phase-39-session-memory/
```

未提交 commit。