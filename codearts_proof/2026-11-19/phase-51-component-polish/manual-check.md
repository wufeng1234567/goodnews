# 验证记录（2026-11-19，phase-51）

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

新增前端用例：

```
✓ apps/web/tests/useImagePreview.test.ts (4 tests)
  ✓ starts closed with no source
  ✓ opens with the attachment url
  ✓ closes and releases the source
  ✓ switches source when previewing another attachment
```

说明：`vitest.config.ts` 的 `environment` 是 `node`，`useImagePreview` 只依赖 Vue 的 `ref`，无需 jsdom，因此可以在现有环境直接测。

## 3. Lint

```
$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

两条为改动前已存在的 warning：

- `CollapsibleCard.vue`：`vue/require-default-prop`
- `MarkdownBody.vue`：`vue/no-v-html`

本轮删除本地 `ImagePreview` 后产生的两条 `vue/multiline-html-element-content-newline` 已清零。

## 4. 构建

```
$ pnpm build
apps/web build: ✓ built in 2.34s
apps/web build: Done
```

构建产物中确认父级 scoped 样式仍命中子组件根元素：

```
.attachments-row[data-v-*]{padding:8px 2px 2px}
.message-attachments[data-v-*]{margin-top:6px}
```

## 5. 只读复核

派只读子代理复核本次改动，结论分三类：

- 必须修复 1 条：气泡内附件间距 6px → 8px 回归（已通过 `size="lg"` 的 `gap: 6px` 修复）；
- 建议改进 9 条：`align`/`size` 耦合、`is-start` 空类、键盘可达性、`docKind` 枚举外泄、`??` 对空串不兜底、按 index 删除、文档卡片高度被覆盖、if 链耦合、预览实例过多；均已处理；
- 未处理 2 条：前端组件 DOM 级测试需要 jsdom（不新增依赖，本轮只补了纯逻辑 composable 测试）；新文件 CRLF 与仓库既有 LF 不一致（不在本轮扩大改动面）。

复核同时确认：props/emits 签名一致、图片/文档分支闭合、发送后清空不影响已发送引用、无残留旧样式。