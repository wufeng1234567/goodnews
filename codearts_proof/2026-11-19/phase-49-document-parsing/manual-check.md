# 验证记录（2026-11-19，phase-49）

## 1. 文档解析测试

```
$ pnpm exec vitest run apps/server/tests/documents.test.ts --reporter=dot
 ✓ document parsing > parses markdown as plain text
 ✓ document parsing > parses txt and normalizes line endings
 ✓ document parsing > truncates very long text
 ✓ document parsing > rejects unsupported extensions
```

## 2. 上传接口测试

```
$ pnpm exec vitest run apps/server/tests/uploads.test.ts --reporter=dot
 ✓ uploads > stores and serves an image
 ✓ uploads > rejects unsupported mime types
 ✓ uploads > parses an uploaded markdown document
 ✓ uploads > rejects malformed file ids
```

md 用例断言：

- `kind === 'document'`
- `docKind === 'markdown'`
- `text` 包含「正文内容」

## 3. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  27 passed (27)
      Tests  188 passed (188)
exit=0

$ pnpm lint
✖ 3 problems (0 errors, 3 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.35s
apps/web build: Done
```

## 4. 需要人工确认

- 输入框回形针选择 `.md/.txt/.docx/.pdf`，应显示「类型 + 文件名」卡片；
- 选 `.docx` 且文档内含图片时，附件区应额外出现内嵌图片缩略图；
- 发送后，用户消息下显示文档卡片；
- 模型回答应能引用文档正文内容（前 12K）。

## 5. 变更清单

```
M  apps/server/package.json / pnpm-lock.yaml
M  apps/server/src/api/routes/uploads.ts
M  apps/web/src/api/resources.ts
M  apps/web/src/composables/useAgentChat.ts
M  apps/web/src/views/chat/components/{ChatComposer,MessageBubble}.vue
?? apps/server/src/services/documents/service.ts
?? apps/server/tests/documents.test.ts
?? codearts_proof/2026-11-19/phase-49-document-parsing/
```

未提交 commit。