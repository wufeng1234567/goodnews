# 手工验证记录

- 日期：2026-12-04
- 环境：Windows 本机，Node.js `v22.20.0`，pnpm `12.4.1`

## 1. 静态检查与单元测试（于 `D:\goodnews\goodnews_ts`）

### `pnpm typecheck`

```text
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

### `pnpm exec eslint apps/server/src/config/env.ts apps/server/tests/env.test.ts apps/web/vite.config.ts`

- 0 errors, 0 warnings（退出码 `0`）。

### `pnpm vitest run apps/server/tests/env.test.ts apps/server/tests/security.test.ts`

```text
 ✓ apps/server/tests/env.test.ts (5 tests) 10ms
 ✓ apps/server/tests/security.test.ts (11 tests) 542ms

 Test Files  2 passed (2)
      Tests  16 passed (16)
```

## 2. 桌面快捷方式 `goodnews.lnk` 新端口实测

1. 终止先前的 `3100`/`5173` 开发实例后确认旧端口释放：
   - `OldPortsActive: 0`（`3100` 与 `5173` 均不再监听）
2. 执行 `Start-Process -FilePath "C:\Users\liu\Desktop\goodnews.lnk"` 后探活：
   - `Api18610` (`http://127.0.0.1:18610/api/v1/health`)：`True`（PID `7948`）
   - `Web18620` (`http://127.0.0.1:18620/`)：`True`（HTTP `200`，PID `39604`）
   - `ViteProxy18620To18610` (`http://127.0.0.1:18620/api/v1/health`)：`True`
3. 快捷方式属性核查：
   - `TargetPath`: `D:\goodnews\goodnews_ts\start-dev.bat`
   - `Description`: `goodnews 开发模式（18620 热更新）`
