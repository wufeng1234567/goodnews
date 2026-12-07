# 验证与运行态检查记录

- 日期：2026-12-04
- 环境：Windows 本机，Node.js `v22.20.0`

## 1. 本机监听端口与实时服务探活

通过只读查询确认以下本地端口正在监听（未启停任何进程）：

- `127.0.0.1:5173`：前端 Vite HMR 开发服务
- `127.0.0.1:3100`：后端 Fastify 开发服务
- `127.0.0.1:3425`：本地模型网关服务

接口探活输出摘要：

- `GET http://127.0.0.1:3100/api/v1/health`
  - `status`: `"ok"`
  - `node`: `"v22.20.0"`
  - `checks`: `{ db: "ok", fts: "ok", llm: "ok", graph: "disabled" }`
- `GET http://127.0.0.1:3100/api/v1/capabilities`
  - 平台能力：`bilibili` (`ok`)、`douyin` (`ok`)、`xiaohongshu` (`not_logged_in`)
  - 模型能力：`text` (`ok`)、`vision` (`not_configured`)
  - 搜索能力：`activeProvider: "html-engines"`（`deepseek-tools: false`, `html-engines: true`, `manual-links: true`）
- `GET http://127.0.0.1:3100/api/v1/sources`
  - 返回 4 个内置源：`src-ithome`（IT之家）、`src-solidot`（Solidot）、`src-sspai`（少数派）、`src-weibo-hot`（微博热搜），全部 `enabled: true` 且 `lastStatus: "ok"`。

## 2. 静态检查与单元测试（于 `D:\goodnews\goodnews_ts` 执行）

### `pnpm typecheck`

```text
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

### `pnpm lint`

```text
✖ 2 problems (0 errors, 2 warnings)
```

两条警告均为既存项：`CollapsibleCard.vue`（`vue/require-default-prop`）与 `MarkdownBody.vue`（`vue/no-v-html`）。

### `pnpm test`

```text
Test Files  38 passed (38)
     Tests  266 passed (266)
```

## 3. 工作区改动复核

仅新增 `codearts_proof/2026-12-04/phase-67-project-overview-survey/` 下 4 个 Markdown 文件，未修改任何现有业务文件或未提交的 `phase-64`~`phase-66` 现场。

## 4. 仓库 Git 状态复查（2026-12-04 20:45）

- `Test-Path "d:\goodnews\.git"`：`False`（根目录无 Git）。
- `git -C "d:\goodnews\goodnews_ts" status -sb`：`## main`，暂存区空，工作区含 10 个 `M`、4 个未追踪源码/测试、4 个未追踪 `codearts_proof` 目录；部分修改文件在 Windows 下提示 `CRLF will be replaced by LF`（受 `.gitattributes` 规范约束）。
- `git -C "d:\goodnews\goodnews_ts" rev-list --left-right --count origin/main...HEAD`：`0  26`（本地 `main` 领先 `origin/main` 26 个提交，无 upstream 绑定）。
- `git -C "d:\goodnews\goodnews_ts" worktree list` / `stash list`：仅主工作树，无 stash。
- `git -C "d:\goodnews\goodnews_python" status -sb`：`## main...origin/main [ahead 3]`，工作区干净，`HEAD` 与 `gitee/main`（`cec1e41`）一致。

## 5. 桌面快捷方式 `goodnews.lnk` 实测（2026-12-04 20:51）

- 启动命令：`Start-Process -FilePath "C:\Users\liu\Desktop\goodnews.lnk"`
- 探活结果：
  - `Api3100` (`http://127.0.0.1:3100/api/v1/health`)：`True`
  - `Web5173` (`http://127.0.0.1:5173/`)：`True`（HTTP 200）
  - `ViteProxy5173To3100` (`http://127.0.0.1:5173/api/v1/health`)：`True`
- 监听端口核查：
  - `127.0.0.1:5173`（PID `21552`）
  - `127.0.0.1:3100`（PID `25492`）
- 结论：快捷方式可以正常拉起完整前后端开发服务及热更新代理，服务保持运行状态。
