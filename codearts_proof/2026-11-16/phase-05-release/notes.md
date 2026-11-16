# Phase 5 笔记：发布与一键启动

时间：2026-11-16

## 1. 静态托管

- `@fastify/static` 注册在根实例，仅 `NODE_ENV=production` 时启用，root 为 `apps/web/dist`。
- `registerErrorHandler` 增加 `spaFallback`：非 `/api` 的 GET 404 返回 `index.html`；`/api/*` 仍是 JSON 404。
- favicon 指向 `/goodnews.ico`，图标从旧项目 `assets/goodnews.ico` 复制（品牌资源，不含运行时依赖）。

## 2. 一键启动

`start-goodnews.bat`：

```bat
cd /d "%~dp0"
if not exist "apps\server\dist\main.js" ( pnpm install && pnpm build )
if not exist "apps\web\dist\index.html" ( pnpm build )
set NODE_ENV=production
start "" cmd /c "timeout /t 2 >nul & start http://127.0.0.1:3000"
node apps\server\dist\main.js
```

首次点击会安装依赖并构建；之后直接启动。关闭黑窗口即停止服务。

## 3. 桌面快捷方式

```text
路径：C:\Users\liu\Desktop\goodnews.lnk
目标：D:\goodnews\goodnews_ts\start-goodnews.bat
工作目录：D:\goodnews\goodnews_ts
图标：D:\goodnews\goodnews_ts\goodnews.ico,0
```

创建方式：PowerShell `WScript.Shell` 的 `CreateShortcut().Save()`。

## 4. 生产验证

```text
GET /                -> 200 text/html（含 favicon 链接）
GET /settings        -> 200（SPA fallback）
GET /api/v1/health   -> {"checks":{"db":"ok","fts":"ok",...}}
GET /goodnews.ico    -> 200 image/vnd.microsoft.icon
GET /api/v1/nope     -> 404 JSON
```

## 5. 未完成与风险

| 项              | 说明                                                       |
| --------------- | ---------------------------------------------------------- |
| Gitee 推送      | `.env` 不存在（无 GITEE_TOKEN），按要求跳过，不猜 token    |
| 25 万条导出压测 | 未执行；当前导出为主线程分批，超过 5 万建议先优化为 worker |
| 依赖审计        | 未跑 `pnpm audit`（需网络）；lockfile 已提交               |
| 抖音/小红书     | 能力未启用，接口明确返回 CAPABILITY_UNAVAILABLE            |
| LLM 路由        | 首版规则路由；配置 Key 后仍需后续接入 LLM 规划             |
| 图片/多模态     | 未实现                                                     |
