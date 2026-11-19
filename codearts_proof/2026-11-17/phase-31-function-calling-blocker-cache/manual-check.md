# 验证记录（2026-11-17，phase-31）

命令均在 `D:\goodnews\goodnews_ts` 执行，输出为真实摘要。

## 1. Function calling：真实模型验证（临时测试，跑完已删除）

### 第一次（暴露问题）

```
[fc] {
  "toolCalls": ["model_config"],
  "toolResults": ["true:当前模型配置"],
  "text": "当前模型配置我调用了配置查询，接口返回成功（`ok: true`），但返回值里只有一句摘要「当前模型配置」，**没有带出具体字段**（provider / model / baseUrl / apiKey 都是空的），所以我拿不到实际的配置"
}
 ✓ 4046ms
```

### 修复工具结果回传后（第二次）

```
[fc] {
  "toolCalls": ["model_config"],
  "toolResults": ["true:当前模型配置"],
  "text": "当前模型配置当前模型配置如下：\n\n- **服务商**：deepseek\n- **模型**：deepseek-flash\n- **Base URL**：https://api.deepseek.com\n- **API Key**：sk-***"
}
 ✓ 1768ms
```

结论：模型自主选择工具 → 工具执行 → 明细回传 → 基于明细回答，闭环成立。

## 2. Function calling 单元测试

```
$ pnpm exec vitest run apps/server/tests/function-calling.test.ts --reporter=verbose
 ✓ zodToJsonSchema > keeps required fields and strips defaults from required list
 ✓ zodToJsonSchema > converts enums and arrays
 ✓ zodToJsonSchema > produces object parameters for every registered tool
 ✓ function calling in LlmClient > sends tools and accumulates streamed tool calls
 ✓ function calling in LlmClient > serializes assistant tool calls and tool results back to the API
 ✓ agent tool loop > executes a model-requested tool and returns the follow-up answer

 Test Files  1 passed (1)
      Tests  6 passed (6)
```

关键断言：

- 请求体含 `tools[0].function.name === 'fetch_hot'` 且 `tool_choice === 'auto'`；
- 两帧增量 arguments 被拼成 `{"keyword":"AI"}`；
- assistant 消息序列化为 `tool_calls`，tool 消息序列化为 `tool_call_id`；
- tool loop 测试断言回传内容包含 `deepseek-flash`，否则模型回答「未拿到配置明细」。

## 3. Blocker 角标测试

```
$ pnpm exec vitest run apps/server/tests/diagnosis-pipeline.test.ts --reporter=dot
 ✓ apps/server/tests/diagnosis-pipeline.test.ts (21 tests)
```

新增用例 `annotates matching points with blocker findings`：

- p1 收到 blocker + warning，断言 `reviewBlockers` 只有 blocker 的 message；
- p2 无 finding，断言 `reviewBlockers === undefined`。

## 4. 缓存物理清理测试

```
$ pnpm exec vitest run apps/server/tests/search-cache.test.ts --reporter=verbose
 ✓ search cache lifecycle > returns cached payload before expiry
 ✓ search cache lifecycle > physically purges expired rows
 ✓ search cache lifecycle > is a no-op when nothing is expired

 Test Files  1 passed (1)
      Tests  3 passed (3)
```

## 5. 四条命令（最终）

```
$ pnpm typecheck; echo exit=$?
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot; echo exit=$?
 Test Files  22 passed (22)
      Tests  151 passed (151)
exit=0

$ pnpm build; echo exit=$?
apps/web build: ✓ built in 2.30s
apps/web build: Done
exit=0

$ pnpm lint; echo exit=$?
✖ 2 problems (0 errors, 2 warnings)
exit=0
```

对比上一轮：141 → 151 用例（新增 10：function calling 6 + 缓存 3 + blocker 1）。

## 6. 变更清单

```
M  apps/server/src/agent/runtime.ts
M  apps/server/src/agent/tools.ts
M  apps/server/src/services/llm/client.ts
M  apps/server/src/services/diagnosis/pipeline/assemble.ts
M  apps/server/src/services/diagnosis/pipeline/run.ts
M  apps/server/src/infra/db/repositories/diagnosis-repository.ts
M  packages/contracts/src/diagnosis.ts
M  apps/web/src/api/resources.ts
M  apps/web/src/views/diagnose/components/PointCard.vue
M  apps/server/tests/diagnosis-pipeline.test.ts
?? apps/server/src/agent/schema.ts
?? apps/server/tests/function-calling.test.ts
?? apps/server/tests/search-cache.test.ts
?? codearts_proof/2026-11-17/phase-31-function-calling-blocker-cache/
```

未提交 commit（`/goal` 规范）。