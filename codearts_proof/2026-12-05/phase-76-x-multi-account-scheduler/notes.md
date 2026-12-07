# Phase 76 工程实施记录

## 改动清单
- 协议与迁移：
  - `packages/contracts/src/x-accounts.ts`（48 行）
  - `packages/contracts/src/index.ts`（9 行）
  - `apps/server/src/infra/db/migrations.ts`（658 行，新增 v15 `x_multi_accounts`）
- 后端凭据与调度：
  - `apps/server/src/services/credentials/x-cdp.ts`（350 行，独立目录、锁键、动态端口分配）
  - `apps/server/src/services/credentials/x-identity.ts`（329 行，`twid` / `Viewer` / DOM 探测与无头验证）
  - `apps/server/src/services/credentials/x-account-utils.ts`（241 行，校验、掩码、视图转换、调度参数读写）
  - `apps/server/src/services/credentials/x-accounts.ts`（615 行，多账号 CRUD、双向同步、健康计数）
  - `apps/server/src/services/credentials/x-scheduler.ts`（281 行，分型调度、并发门控、故障诊断）
  - `apps/server/src/services/credentials/x-login.ts`（622 行，按 `accountId` 隔离登录并自动采集 `@handle`）
  - `apps/server/src/services/credentials/login-service.ts`（473 行，支持并发多号登录任务与 `xAccounts` 写入）
  - `apps/server/src/services/hot/x-capture.ts`（669 行，接入调度池并发池、429/401/403 接力与 `SearchTimeline` 受限探测）
  - `apps/server/src/services/hot/global-service.ts`（675 行）、`apps/server/src/services/search/channels.ts`（622 行）、`apps/server/src/services/search/service.ts`（407 行）
  - `apps/server/src/api/routes/x-accounts.ts`（128 行）、`apps/server/src/api/routes/platforms.ts`（121 行）、`apps/server/src/app.ts`（197 行）
- 前端界面：
  - `apps/web/src/api/x-accounts.ts`（143 行）、`apps/web/src/api/global-hot.ts`（304 行）、`apps/web/src/api/resources.ts`（682 行）
  - `apps/web/src/composables/useXAccounts.ts`（352 行）
  - `apps/web/src/views/settings/components/XAccountManager.vue`（466 行）、`PlatformAuthCard.vue`（467 行）
  - `apps/web/src/views/collect/components/GlobalHotAuthPopover.vue`（381 行）、`apps/web/src/views/collect/composables/useGlobalHot.ts`（648 行）、`GlobalHotPanel.vue`（528 行）
- 测试：
  - `apps/server/tests/x-accounts.test.ts`（覆盖 Profile 隔离、身份提取、旧凭据自动迁移、多号 CRUD 不泄密、worker 优先调度、LRU、主号兜底开关、并发上限与 429 冷却恢复）

## 踩坑与修复
1. `x-accounts.ts` 初始实现达 874 行，超过仓库 ESLint `max-lines: 700` 规则，拆分为 `x-account-utils.ts`（241 行）+ `x-accounts.ts`（615 行）。
2. `x-scheduler.ts` 在开启 `allowMainFallback: false` 时 `diagnoseUnavailable` 原本基于全量池判定导致提示未准确反映采集号冷却状态；修正为先按 `allowMainFallback` 过滤 `candidatePool`。
3. `app.ts` 初版存在 `let loginServiceRef` 未重赋值 ESLint `prefer-const` 报错，改为先创建 `platformLoginService` 再注入 `isExternalBusy` 闭包。
4. 实机抓包发现部分受限 X 账号虽 Cookie 未失效但调用 `SearchTimeline` 返回 `InvalidArgument: ProductDisabled (DenySuspendedUsers)`，已在 `x-capture.ts` 接入检测并在有健康备用号时尝试切换号池、提示用户加新采集号。
