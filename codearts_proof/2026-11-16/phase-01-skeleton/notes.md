# Phase 1 笔记：实现说明与自检

时间：2026-11-16

## 1. 实际目录

```text
goodnews_ts/
  package.json                # workspace 根，脚本聚合
  pnpm-workspace.yaml         # packages + onlyBuiltDependencies
  tsconfig.base.json          # strict 基线
  eslint.config.js            # flat config，max-lines 700 error
  prettier.config.js
  vitest.config.ts
  .env.example
  packages/contracts/
    src/errors.ts             # 错误码 + ApiError schema + ERROR_META
    src/health.ts             # health 契约
    src/capabilities.ts       # 能力矩阵契约
    src/index.ts
  apps/server/
    src/config/env.ts         # zod 校验，PORT/LOG_LEVEL/DATA_DIR
    src/plugins/security.ts   # Host / Origin / Sec-Fetch-Site
    src/plugins/error-handler.ts
    src/api/routes/health.ts
    src/app.ts
    src/main.ts
    tests/env.test.ts
    tests/health.test.ts
    tests/security.test.ts
  apps/web/
    src/App.vue               # Phase 1 占位页
    src/main.ts
    src/styles/tokens.css     # CSS 变量（含暗色）
    src/styles/base.css       # reset + 可访问性
    vite.config.ts
```

## 2. 关键决策

| 决策                                              | 理由                                                                                          |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 安全插件注册在根实例（普通函数，不用 register）   | `setErrorHandler` / `setNotFoundHandler` 在子插件作用域不覆盖兄弟插件；根实例注册才能统一处理 |
| Host 解析单独处理 `[::1]`                         | Windows 下 IPv6 回环的 Host 头是 `[::1]:port`，简单 `lastIndexOf(':')` 会截错                 |
| 写操作要求 Origin 必须存在                        | 缺失或 `null` 一律 403，防止非浏览器客户端与 `file://` 页面绕过                               |
| `Sec-Fetch-Site` 只在存在时校验                   | 旧浏览器不发该头，不能用它做唯一判据                                                          |
| env 用 zod `safeParse` 并抛中文错误               | 启动失败信息对用户可读，不用框架默认堆栈                                                      |
| health 的 checks 用 `not_configured` / `disabled` | Phase 1 没有 DB/LLM/图谱，不谎报 `ok`                                                         |
| contracts 先 build 再 typecheck                   | server 通过 `dist/index.d.ts` 解析类型；`pnpm -r` 拓扑顺序保证 contracts 先执行               |
| web 只用 tokens + scoped                          | 符合样式规范，Phase 4 直接沿用                                                                |

## 3. 踩坑记录

| 现象                                            | 原因                                                                       | 处理                                                                                                                              |
| ----------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm-workspace.yaml` 写入报 YAML 解析错误      | 写入工具的 YAML 校验器异常（`parse is not a function`），内容本身合法      | 改用 shell `printf` 落盘                                                                                                          |
| `ERR_PNPM_IGNORED_BUILDS`（esbuild / vue-demi） | pnpm 12 不再读取 `package.json` 的 `pnpm` 字段，且默认阻止依赖 postinstall | 在 `pnpm-workspace.yaml` 配 `onlyBuiltDependencies`，再执行 `pnpm approve-builds --all --yes`；pnpm 12 内部把它记为 `allowBuilds` |
| `error is of type 'unknown'`（error-handler）   | Fastify 5 的 `setErrorHandler` 回调参数推断为 unknown                      | 显式标注 `error: FastifyError`                                                                                                    |
| `FSTDEP023 disableRequestLogging deprecated`    | Fastify 6 将移除该顶层选项                                                 | 直接删除该选项（默认不禁用请求日志）                                                                                              |
| Vue 模板换行 warning 与 Prettier 冲突           | `vue/singleline-html-element-content-newline` 与 Prettier 互相覆盖         | 关闭该规则与 `vue/html-self-closing`，格式化统一交给 Prettier                                                                     |
| `prettier --check` 全仓库失败（CRLF）           | Windows 默认 CRLF，Prettier 默认 LF                                        | 新增 `.gitattributes`（`eol=lf`）并设 `endOfLine: 'lf'`                                                                           |

## 4. 依赖与配置

- 根 devDependencies：typescript 5.9.3、eslint 9.39.5、typescript-eslint 8.72.2、
  eslint-plugin-vue 9.33.0、prettier 3.10.1、vitest 2.1.9、@types/node 22.20.5、vue-eslint-parser。
- server：fastify 5.x、zod 3.x、tsx（dev）。
- web：vue 3.5、vue-router 4.5、pinia 2.3、vite 6.x、vue-tsc 2.x。
- `pnpm-workspace.yaml` 的 `onlyBuiltDependencies`：better-sqlite3、esbuild、vue-demi。
- 未引入 better-sqlite3 实体（Phase 2 再加），但白名单已提前配置。

## 5. Gate B 自检输出

```text
$ pnpm typecheck            # 先 build contracts，再 -r typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done  # src + tests（tsconfig.test.json）

$ pnpm lint
$ eslint .
(0 error, 0 warning)

$ pnpm format:check
All matched files use Prettier code style!

$ pnpm test
Test Files  4 passed (4)
Tests       21 passed (21)
Duration    1.68s

$ pnpm build
packages/contracts build: Done
apps/server build: Done
apps/web build: 29 modules transformed, dist/assets/index-*.js 66.38 kB
```

## 6. 运行时验证

```text
GET /api/v1/health
{"status":"ok","version":"0.0.0","uptimeSec":2,"node":"v22.20.0",
 "checks":{"db":"not_configured","fts":"not_configured",
           "llm":"not_configured","graph":"disabled"}}

Host: evil.example.com        -> 403 FORBIDDEN
Host: [::1]:3000              -> 200（修复前为 403）
Host: LOCALHOST:3000          -> 200（大小写不敏感）
Host: 127.0.0.1:3000@evil.com -> 403（userinfo 走私被拒）
POST 无 Origin                -> 403
POST Origin: null             -> 403
POST Origin: http://127.0.0.1:5173 -> 404（跨端口本机允许）
POST Origin: https://evil.example.com -> 403
GET /api/v1/nope              -> 404 {"code":"NOT_FOUND"}
```

## 7. Review 修复记录

Phase 1 子代理 Review：无 P0，6 项 P1 已修。

| #   | 问题                                  | 修复                                                  |
| --- | ------------------------------------- | ----------------------------------------------------- |
| 1   | IPv6 回环被误拒                       | Host 改用 `new URL` 解析，统一小写去括号，补 3 条测试 |
| 2   | `.env` 从不加载                       | 新增 `loadDotEnv()`，已存在环境变量优先               |
| 3   | 403/404/413 都映射为 INVALID_ARGUMENT | 新增 NOT_FOUND / FORBIDDEN / PAYLOAD_TOO_LARGE        |
| 4   | 构建白名单文档错误                    | 更正为 workspace 配置 + pnpm 12 `allowBuilds` 说明    |
| 5   | typecheck 依赖隐式 emit               | contracts 改 `--noEmit`，根脚本先 build               |
| 6   | 关键测试缺失                          | 新增 8 条用例，总数 13 → 21                           |

P2 已采纳：`color-scheme`、移除全局圆角覆盖、关闭生产 sourcemap、`strictPort`、
`.gitattributes` + `endOfLine: lf`、tests 纳入 typecheck、关闭冲突的 Vue 格式规则。

## 8. 已知未完成（按计划留给后续阶段）

- 数据库、migration、FTS5 探针（Phase 2）。
- import 方向 ESLint 规则（等 services/infra 目录出现后生效）。
- 生产静态托管（Phase 5）。
- SSE 协议、上传、Agent（Phase 4）。
- `server.log` 未持久化到仓库（验证用临时输出，已忽略）。
