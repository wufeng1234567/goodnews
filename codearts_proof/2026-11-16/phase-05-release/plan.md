# Phase 5 计划：发布与一键启动

时间：2026-11-16
状态：完成

## 目标

1. 生产模式由后端托管前端构建产物（SPA fallback）。
2. 提供桌面快捷方式，一键启动并打开浏览器，使用 goodnews 图标。
3. 最终检查与验收。

## 任务清单

| #   | 任务                                           | 状态 |
| --- | ---------------------------------------------- | ---- |
| 1   | @fastify/static 静态托管                       | 完成 |
| 2   | SPA fallback（非 /api 的 GET 返回 index.html） | 完成 |
| 3   | favicon 指向 goodnews.ico                      | 完成 |
| 4   | start-goodnews.bat（自动安装/构建/启动）       | 完成 |
| 5   | 桌面快捷方式 + 图标                            | 完成 |
| 6   | 生产模式端到端验证                             | 完成 |
| 7   | 最终记录                                       | 完成 |

## 验收

- [x] `NODE_ENV=production` 下 `/` 返回 HTML
- [x] `/settings` 返回 index.html（SPA fallback）
- [x] `/api/v1/health` 返回 JSON，`/api/v1/nope` 返回 404
- [x] `/goodnews.ico` 返回 `image/vnd.microsoft.icon`
- [x] 桌面快捷方式 `C:\Users\liu\Desktop\goodnews.lnk` 目标与图标正确
- [x] typecheck / lint / test / build 全绿
- [ ] Gitee 推送（`.env` 缺失，跳过）
