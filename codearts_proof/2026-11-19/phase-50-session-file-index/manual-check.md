# 验证记录（2026-11-19，phase-50）

## 1. 类型检查

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

## 2. 单元测试

```
$ pnpm exec vitest run
Test Files  28 passed (28)
     Tests  193 passed (193)
```

新增用例：

```
✓ apps/server/tests/uploads.test.ts (5 tests)
  ✓ uploads > records uploads into the session file index
```

## 3. Lint

```
$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

两条均为改动前已存在的 warning：

- `CollapsibleCard.vue`：`vue/require-default-prop`
- `MarkdownBody.vue`：`vue/no-v-html`

## 4. 构建

```
$ pnpm build
apps/web build: ✓ built in 2.32s
apps/web build: Done
```

## 5. 手工核对点

| 检查项 | 结果 |
|---|---|
| 无 `sessionId` 上传 | 正常返回文件，不写索引，不报错 |
| 非法 `sessionId` | 视为未提供，不写索引 |
| 文档上传 | 登记文档本体 + 每张内嵌图片各一行 |
| `list_session_files` | 返回 `source_list` 块，来源显示「用户上传 / 文档内嵌」 |