# 代码改动记录

## 端口对照

- 生产单进程端口：`3000` → `18600`
- 开发后端端口（`tsx watch`）：`3100` → `18610`
- 开发前端端口（Vite HMR）：`5173` → `18620`

## 修改文件清单

1. `apps/server/src/config/env.ts`：`PORT` schema 默认值由 `3000` 改为 `18600`。
2. `apps/server/tests/env.test.ts`：更新默认端口单测断言为 `18600`。
3. `apps/web/vite.config.ts`：默认 `/api` 代理目标改为 `http://127.0.0.1:18600`，新增 `webPort = Number(process.env.VITE_PORT) || 18620` 作为 `server.port`。
4. `.env` & `.env.example`：`PORT=3000` 改为 `PORT=18600`（未回显或改动任何密钥字段）。
5. `start-goodnews.bat`：`if not defined PORT set PORT=18600`，启动提示与浏览器地址改用 `%PORT%`。
6. `start-dev.bat`：开发端口切换为后端 `18610`、前端 `18620`（显式导出 `PORT=18610`、`VITE_PORT=18620`、`VITE_API_TARGET=http://127.0.0.1:18610`）。
7. `README.md`、`docs/backend-plan.md`、`goodnews_ts/AGENTS.md`、`d:\goodnews\AGENTS.md`：同步端口说明（保留“不终止 3000 端口他用进程”警示）。
8. `C:\Users\liu\Desktop\goodnews.lnk`：将描述更新为 `goodnews 开发模式（18620 热更新）`。

## 说明

- `api.test.ts`、`health.test.ts`、`platforms.test.ts`、`security.test.ts`、`session-delete.test.ts`、`uploads.test.ts` 中通过 `app.inject()` 传入的虚拟测试参数 `PORT: 3000` / `origin: 'http://localhost:5173'` 不实际绑定网络端口，无需修改，全数保持通过。
