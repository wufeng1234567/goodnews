# Phase 1 手动验证清单

时间：2026-11-16

## 1. 安装与检查

```bat
cd /d D:\goodnews\goodnews_ts
pnpm install
pnpm -r typecheck
pnpm lint
pnpm test
pnpm build
```

预期：

- install 无 `ERR_PNPM_IGNORED_BUILDS`；
- typecheck 三个包 Done；
- lint 0 error 0 warning；
- test 3 个文件 13 个用例通过；
- build 生成 `packages/contracts/dist`、`apps/server/dist`、`apps/web/dist`。

## 2. 启动服务

```bat
cd /d D:\goodnews\goodnews_ts
node apps/server/dist/main.js
```

预期：监听 `127.0.0.1:3000`，控制台输出 pino JSON 日志。

## 3. 健康检查

```bat
curl -H "Host: 127.0.0.1:3000" http://127.0.0.1:3000/api/v1/health
```

预期：

```json
{"status":"ok","version":"0.0.0","uptimeSec":N,"node":"v22.20.0",
 "checks":{"db":"not_configured","fts":"not_configured","llm":"not_configured","graph":"disabled"}}
```

## 4. 安全边界

```bat
curl -o NUL -w "%%{http_code}\n" -H "Host: evil.example.com" http://127.0.0.1:3000/api/v1/health
curl -o NUL -w "%%{http_code}\n" -X POST -H "Host: 127.0.0.1:3000" -H "Content-Type: application/json" -d "{}" http://127.0.0.1:3000/api/v1/x
curl -o NUL -w "%%{http_code}\n" -X POST -H "Host: 127.0.0.1:3000" -H "Origin: http://127.0.0.1:3000" -H "Content-Type: application/json" -d "{}" http://127.0.0.1:3000/api/v1/x
```

预期：`403`、`403`、`404`。

## 5. 前端

```bat
pnpm --filter @goodnews/web dev
```

打开 `http://127.0.0.1:5173`，预期看到 goodnews 占位页（标题 + 说明卡片），
深色模式跟随系统。

## 6. 确认后如何继续

回复“Phase 1 通过”，进入 Phase 2：

- SQLite 连接与 PRAGMA、migration、FTS5 探针
- contracts 扩展（评价、评论、历史）
- 评价引擎（要素计分 + R1–R11）
- 模型配置与掩码、历史查询
- `/factcheck` 兼容别名

## 已知问题

- Phase 1 无数据库，`/health` 的 db/fts/llm 均为 `not_configured`，属预期。
- `pnpm dev` 只启动后端；前端单独用 `pnpm --filter @goodnews/web dev`。
