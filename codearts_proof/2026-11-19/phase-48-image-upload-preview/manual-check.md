# 验证记录（2026-11-19，phase-48）

## 1. 上传接口测试

```
$ pnpm exec vitest run apps/server/tests/uploads.test.ts --reporter=dot
 ✓ uploads > stores and serves an image
 ✓ uploads > rejects unsupported mime types
 ✓ uploads > rejects malformed file ids

 Test Files  1 passed (1)
      Tests  3 passed (3)
```

覆盖：

- 上传 1×1 PNG 返回 200，`url === /api/v1/uploads/{id}`，GET 返回 `image/png`；
- `text/plain` 返回 400；
- `../` 形式的 id 返回 400。

## 2. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  26 passed (26)
      Tests  183 passed (183)
exit=0

$ pnpm lint
✖ 3 problems (0 errors, 3 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.47s
apps/web build: Done
exit=0
```

## 3. 需要人工确认

- 点击输入框左下角回形针，可选择图片；选中后出现缩略图；
- 直接 Ctrl+V 粘贴截图，同样出现缩略图；
- 点击缩略图弹出预览，滚轮缩放、拖拽移动、双击重置、Esc 关闭；
- 带图片发送后，用户消息下方显示附件缩略图，点击同样可预览；
- 纯图片不带文字也能发送。

## 4. 变更清单

```
M  apps/server/src/app.ts
M  apps/web/src/api/resources.ts
M  apps/web/src/composables/useAgentChat.ts
M  apps/web/src/types/agent.ts
M  apps/web/src/views/chat/index.vue
M  apps/web/src/views/chat/components/{ChatComposer,MessageBubble}.vue
?? apps/server/src/api/routes/uploads.ts
?? apps/server/tests/uploads.test.ts
?? apps/web/src/components/ImagePreview.vue
?? codearts_proof/2026-11-19/phase-48-image-upload-preview/
```

未提交 commit。