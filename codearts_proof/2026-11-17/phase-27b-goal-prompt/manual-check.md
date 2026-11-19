# 验证记录（2026-11-17）

本阶段只生成提示词，不修改代码，因此只做事实核对。

## 1. 基线事实（用于写死验收阈值）

```
$ pnpm exec vitest run --reporter=dot
 Test Files  19 passed (19)
      Tests  126 passed (126)
```

```
$ wc -l apps/web/src/views/diagnose/index.vue
716 apps/web/src/views/diagnose/index.vue
```

```
$ pnpm lint
apps/web/src/views/diagnose/index.vue
  701:1  error  File has too many lines (717). Maximum allowed is 700
✖ 3 problems (1 error, 2 warnings)
```

结论：当前 126 用例；`index.vue` 716 行导致 lint 非零退出。因此 `/goal` 的验收写「用例 ≥ 140」「`index.vue` < 700」「`pnpm lint` 退出 0」。

## 2. 能力事实（来自 P0 探测）

- `POST {baseUrl}/chat/completions` 带 `tools` → `finish_reason: tool_calls`，function calling 可用。
- `POST {baseUrl}/tools/search` → HTTP 200，返回真实结果。

因此 `/goal` 允许「有官方 Key 走 provider，无 Key 回退 HTML」两条路径，不需要先做单独探测阶段。

## 3. 交付确认

- 本轮未修改任何业务代码。
- 未执行 `/goal`，由用户自行粘贴执行。