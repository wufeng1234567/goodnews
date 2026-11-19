# 验证记录（2026-11-17，phase-43）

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
apps/web build: ✓ built in 2.58s
apps/web build: Done
exit=0
```

## 需要人工确认

- 「本地模型」与 `▾` 应紧邻，间距约 6px；
- 切换「DeepSeek 官方」后，按钮内部变宽，但右侧发送按钮位置不动；
- 按钮浅色背景块只覆盖文字与箭头，不再是整块 124px。

## 变更清单

```
M  apps/web/src/views/chat/components/ChatComposer.vue
?? codearts_proof/2026-11-17/phase-43-model-picker-spacing/
```

未提交 commit。