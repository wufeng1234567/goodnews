# 验证记录（2026-11-17，phase-42）

## 1. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.45s
apps/web build: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  25 passed (25)
      Tests  174 passed (174)
exit=0
```

## 2. 需要人工确认

- 在「本地模型」与「DeepSeek 官方」之间来回切换，输入框底部左侧按钮宽度应保持不变，不再推动右侧发送按钮；
- 切换后再次点击按钮，菜单能正常打开/关闭，按钮文字始终存在；
- 点击输入框其他区域，菜单应收起；
- 断网或接口失败时，按钮应回滚到原模型，而不是变成空白。

## 3. 变更清单

```
M  apps/web/src/views/chat/components/ChatComposer.vue
M  apps/web/src/views/chat/index.vue
?? codearts_proof/2026-11-17/phase-42-model-picker-fix/
```

未提交 commit。