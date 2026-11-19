# 验证记录（2026-11-17，phase-44）

## 命令

```
$ pnpm typecheck
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.59s
apps/web build: Done
exit=0
```

## 需要人工确认

- 模型选择按钮与发送按钮之间距离约 6px，紧邻；
- 点击模型选择，菜单应向左展开，右边缘与按钮对齐，不再贴输入框右边；
- 在「本地模型」与「DeepSeek 官方」之间切换，发送按钮位置不动。

## 变更清单

```
M  apps/web/src/views/chat/components/ChatComposer.vue
?? codearts_proof/2026-11-17/phase-44-model-picker-align/
```

未提交 commit。