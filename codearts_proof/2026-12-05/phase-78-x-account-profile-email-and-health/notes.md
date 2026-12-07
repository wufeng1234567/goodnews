# 工程变更记录（Phase 78）

- 完成时间：2026-12-05

## 修改与新增文件清单

### 契约与数据库层
- `packages/contracts/src/x-accounts.ts`：新增 `XAccountSearchStatus`（`'ok' | 'restricted' | 'unknown'`），在 `XAccountView` 新增 `email`、`searchStatus`，在 `XAccountsOverview['summary']` 新增 `searchOk`。
- `apps/server/src/infra/db/migrations-v15.ts`（新增）：拆分 v15/v16 迁移并新增 DB migration v17（`x_account_email_and_search_health`，为 `x_accounts` 增加 `email` 与 `search_status` 列）。
- `apps/server/src/infra/db/migrations.ts`：引入并展开 `...xMigrations`，保持文件行数远低于 ESLint 700 行上限。

### 后端凭证探针、账号池与调度路由
- `apps/server/src/services/credentials/x-cdp.ts`：静默抓取与校验浏览器默认视口调整为 `1440x900`，展开 X 侧栏完整用户信息区域，保持 `--headless=new` 与 `windowsHide: true`。
- `apps/server/src/services/credentials/x-identity.ts`：扩展 `probeXIdentityFromPage` 支持 DOM 侧栏/`UserName`/`UserByScreenName`/`__INITIAL_STATE__` 身份读取及 `users/email_phone_info.json` 邮箱探测；`verifyXAccountSession` 区分 `inHomeWait` 判定失效与个人主页/`SearchTimeline` 健康度探测（受限不误判掉线）。
- `apps/server/src/services/credentials/x-account-utils.ts` & `apps/server/src/services/credentials/x-accounts.ts`：支持 `email` 存取/回填/手动编辑、`updateSearchStatus`、并发受控的 `verifyAllAccounts` 及 `summary.searchOk` 统计。
- `apps/server/src/api/routes/x-accounts.ts`：新增 `POST /x/accounts/verify-all`，支持创建/更新账号 `email` 字段，并在非测试环境保存或新增 Cookie 后后台异步触发 `verifyAccount` 自动识别身份；严格保留 `/api/v1/platforms/*` 脱敏行为。
- `apps/server/src/services/credentials/x-login.ts`：浏览器登录确认后短等待侧栏节点并探针补采 `@handle`、昵称、头像与邮箱。
- `apps/server/src/services/credentials/x-scheduler.ts`、`apps/server/src/services/hot/x-capture.ts`、`apps/server/src/services/x-bloggers/capture.ts`：公开抓取调度优先选择 `searchStatus !== 'restricted'` 的采集号，并在 `SearchTimeline` 执行反馈时动态更新 `ok` / `restricted`。

### 前端设置页与顶部状态弹窗
- `apps/web/src/api/x-accounts.ts` & `apps/web/src/composables/useXAccounts.ts`：接入 `email`、`searchStatus`、`summary.searchOk` 与 `verifyAllXAccounts()`；页面首次加载发现已登录账号缺少 `@handle` 或 `email` 时自动静默批量校验补全。
- `apps/web/src/views/settings/components/XAccountManager.vue` & `apps/web/src/views/settings/components/x-account-manager.css`（新增样式分离）：展示头像与首字母兜底、`@handle`、昵称、完整邮箱（点击复制 / 内联编辑 `+ 填写邮箱`）、`搜索受限` / `搜索可用` 状态标签及 `一键校验全部` 按钮。
- `apps/web/src/views/collect/components/GlobalHotAuthPopover.vue`：顶部气泡同步展示 `@handle`、邮箱/昵称、`搜索受限` 状态与 `全部校验` 入口。

### 测试与构建规范
- `apps/server/tests/x-accounts.test.ts`：补充完整邮箱返回、`autoAuth` 回填、`PATCH` 修改邮箱、`/api/v1/platforms` 脱敏兼容、`searchStatus` 调度优先级切换与 `summary.searchOk` 单测。
- `eslint.config.js`：补充忽略 `**/data/**`、`**/data-dev/**` 运行时浏览器缓存目录。

## 踩坑与修复
- `tests/keyword-search.test.ts` 与 `tests/x-bloggers.test.ts` 中 mock `LlmClient.complete` 首参数原声明为 `{ role: string; content: string }[]`，与实际 `LlmMessage[]`（`content: string | LlmContentPart[]`）不兼容，修正后 `tsc --noEmit` 一次性通过。
- `x-capture.ts` 保持严格 `< 685` 行、`x-accounts.ts` 保持 660 行，全部源文件低于 ESLint `max-lines: 700` 红线。
