# AI 交互摘要

## 端口排查与选型

1. 扫描 `goodnews_ts` 源码、配置文件与启动脚本中所有 `3000` / `3100` / `5173` 引用，并核查本机当前监听端口与 Windows `netsh interface ipv4 show excludedportrange protocol=tcp` 保留段。
2. 发现本机 `3100`、`3306`、`3425`、`4001–9410` 等端口密集占用（含 `5174` 已被占用），Windows TCP 保留段集中在 `50000+`。
3. 选定专属高位端口组：
   - 生产单进程端口（`PORT` 默认值 / `.env` / `start-goodnews.bat`）：`3000` → **`18600`**
   - 开发后端 watch 端口（`start-dev.bat`）：`3100` → **`18610`**
   - 开发前端 Vite HMR 端口（`start-dev.bat` / `vite.config.ts` / `goodnews.lnk`）：`5173` → **`18620`**（支持 `VITE_PORT` 覆盖）

## 方案与落地要点

1. `apps/web/vite.config.ts` 新增 `VITE_PORT` 支持（默认 `18620`），并将默认 `/api` 代理目标从 `127.0.0.1:3000` 改为 `127.0.0.1:18600`。
2. `start-goodnews.bat` 在未显式传入 `PORT` 时默认设置为 `18600`，控制台与浏览器跳转动态读取 `%PORT%`。
3. `start-dev.bat` 同步更新为后端 `18610`、前端 `18620`（设置 `PORT=18610`、`VITE_PORT=18620`、`VITE_API_TARGET=http://127.0.0.1:18610`）。
4. 同步更新 `apps/server/src/config/env.ts` 默认值、`apps/server/tests/env.test.ts` 断言、`.env` / `.env.example`、`README.md`、`docs/backend-plan.md`、两个 `AGENTS.md` 以及桌面 `goodnews.lnk` 描述。
5. 未触碰其他项目进程，精确关闭刚才拉起的旧 `3100`/`5173` 开发实例后，通过 `goodnews.lnk` 重新拉起并实测 `18610` 与 `18620` 及反向代理全部就绪。
