# 工程优化与排错记录（Phase 70）

## 一、核心改动文件

### 1. Chrome 隔离、后台静默抓取与登录状态同步
- `apps/server/src/services/credentials/x-cdp.ts`：新增 `resolveXProfileDir`（`resolve()` 绝对路径）、`parseXCookieHeader`、`launchSilentXCaptureSession`（端口 `18631`、`--headless=new`、`--profile-directory=Default`、`--disable-features=ProfilePickerOnStartup`、`windowsHide: true` 且用完即销毁进程）；交互登录 `connectOrLaunchXCdp` 增加 `closeWindow()`，登录成功或取消后自动关闭临时登录窗。
- `apps/server/src/services/credentials/x-login.ts`：结束 `runXBrowserLogin` 时通过 `session.closeWindow()` 收尾（仅在 `needs_human` 等待阶段保留窗口）。
- `apps/server/src/services/credentials/login-service.ts`：所有平台浏览器 Profile 统一用 `resolve()` 绝对路径并固定 `--profile-directory=Default`；新增 `getActiveTask(platform)` 供前端跨刷新恢复正在进行的 X 登录态。
- `apps/server/src/services/hot/x-capture.ts`：以 `credentials.resolveCookie('x')` 判定登录态（未登录零浏览器直跳），已登录则走 `launchSilentXCaptureSession` + Cookie 注入 + 动态等待 X GraphQL 到达后滚动抓取，并通过 `onProgress` 实时汇报单频道进度与预览条目。

### 2. SSE 实时流式推送链路
- `apps/server/src/services/hot/triage/types.ts`：新增 `GlobalHotPreviewItem` 与 `GlobalHotStreamEvent`（`stage`、`source_start`、`source_done`、`triage_done`、`flash_batch`、`done`、`error`）。
- `apps/server/src/services/hot/triage/layer3-flash.ts` & `pipeline.ts`：新增 `onRuleTriageDone`、`onFlashBatchStart`、`onFlashBatchDone` 回调钩子。
- `apps/server/src/services/hot/global-service.ts`：扩充 `getXAuthStatus()`（返回脱敏凭证、更新时间与 `activeLogin`），升级 `refresh(options, onEvent?)` 实时发射流式事件。
- `apps/server/src/api/routes/global-hot.ts`：新增 `POST /global-hot/refresh/stream`（SSE 心跳保活 + 客户端断连自动触发 `AbortController`）。

### 3. 前端极简 UI 与状态持久化
- `apps/web/src/api/global-hot.ts`：新增 `streamRefreshGlobalHot`（ReadableStream SSE 解析器）。
- `apps/web/src/views/collect/composables/useGlobalHot.ts`：整合 `localStorage` 记忆（分类/平台/排序/X 开关/中文速览开关）、SSE 流式增量更新（初筛列表先现、中文速览逐批填回）与行内 X 登录/Cookie/自动凭据/注销操作。
- `apps/web/src/views/collect/components/{GlobalHotAuthPopover.vue,GlobalHotSourcePopover.vue,GlobalHotLiveStrip.vue,GlobalHotPanel.vue}` & `apps/web/src/views/collect/index.vue`：拆分为单一职责小组件，采用三步引导工具条、单行等高筛选栏、粘性吸顶限高透明滚动条过程条、骨架屏及发丝线 2 行条目视图，并在 `collect/index.vue` 记忆上次停留页签。

## 二、排查解决的问题
1. `x-capture.ts` 初始误写 `credentials.getCookie`，对照 `PlatformCredentialService` 修正为 `resolveCookie`。
2. 首次真机 SSE 联调发现 `triage_done.dropped` 仅计入一层淘汰而遗漏二层规则/96h 淘汰计数，已在 `pipeline.ts` 补齐 `readyItems` 淘汰计数并复测通过。

### 3. 吸顶折叠头间隙与原生 `▲` 滚动条箭头修复（对照 `pitfalls/sticky-header-padding-gap`）
- **根因 1**：宿主滚动容器 `apps/web/src/views/collect/index.vue`（`.collect`）原先设置了 `padding: 24px 20px 40px`，导致 `.gh-live__head` 在顶部静止与吸顶时下移 24px，正文条目从上方 24px 缝隙露头。已按笔记将 `.collect` 改为 `padding: 0 20px 40px`，并将 `margin-top: 24px` 移交给首个非吸顶元素 `.collect__tabs`（`sources.css`）。
- **根因 2**：Chromium 121+ 同时存在标准 `scrollbar-width` 与 `::-webkit-scrollbar` 时会忽略后者并退回 Windows 原生 `▲` 滚动条；已移除 `GlobalHotLiveStrip.vue` 与 `GlobalHotSourcePopover.vue` 中的 `scrollbar-width`/`scrollbar-color`，统一采用 `vue/collapsible-folder-section` 的纯 `3.5px` 悬停隐形细滚动条与无边框高透明贴顶毛玻璃头部（`z-index: 10`，`94%` `--os-bg` 底色防重影）。
