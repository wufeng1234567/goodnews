# 验证记录（2026-11-17，phase-41）

## 1. 模型档案测试

```
$ pnpm exec vitest run apps/server/tests/model-profiles.test.ts --reporter=verbose
 ✓ model profiles > exposes the two selectable profiles
 ✓ model profiles > switches resolution to the local gateway
 ✓ model profiles > switches resolution to the official DeepSeek endpoint
 ✓ model profiles > falls back to custom config after a manual save
 ✓ model profiles > rejects unknown profile ids

 Test Files  1 passed (1)
      Tests  5 passed (5)
```

关键断言：

- `activateProfile('local')` 后 `resolve()` 的 baseUrl 为 `http://127.0.0.1:3425/v1`、model 为 `workbuddy/deepseek-v4.1-flash`；
- `activateProfile('deepseek')` 后 baseUrl 为 `https://api.deepseek.com`、model 为 `deepseek-flash`、apiKey 取默认值；
- `update()` 后 `getProfiles().active === 'custom'`，配置回到手动保存值；
- 未知 id 抛 `未知模型档案`。

## 2. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  25 passed (25)
      Tests  174 passed (174)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.71s
apps/web build: Done
exit=0
```

## 3. 需要人工确认

- 输入框左下角应显示「本地模型 ▾」或「DeepSeek 官方 ▾」；
- 点开应向上弹出两项，每项两行：档案名 + 模型名；
- 切换后立即生效，下一次提问使用新模型；
- `.env` 没有 key 时，「DeepSeek 官方」应为置灰不可选。

## 4. 变更清单

```
M  apps/server/src/services/model-config/service.ts
M  apps/server/src/api/routes/models.ts
M  apps/web/src/api/resources.ts
M  apps/web/src/views/chat/components/ChatComposer.vue
M  apps/web/src/views/chat/index.vue
?? apps/server/tests/model-profiles.test.ts
?? codearts_proof/2026-11-17/phase-41-model-picker/
```

未提交 commit。