# AI 交互摘要（Phase 78）

## 问题定位与探针结论

1. **采集号身份空白原因**：
   - 浏览器登录确认在检测到 `auth_token` / `ct0` Cookie 且离开登录路由后即提前结束，未等待 X SPA 侧栏头像与主页链接节点渲染。
   - 原后台校验视口为 `1280x900`，X 侧栏自动折叠隐藏 `@handle` 与昵称文本；同时 X 2026 Web 前端使用 `DataSaverMode` 等替代了旧 `Viewer` GraphQL。
2. **绑定邮箱探测与兜底方案**：
   - 在已登录 `https://x.com/home` 同源会话下，携 `ct0` CSRF Header 请求 `/i/api/1.1/users/email_phone_info.json`，可返回账号绑定邮箱；若曾配置 `autoAuth.email` 或手动编辑邮箱也可回填并展示在 `XAccountView.email`（保留旧版 `/platforms/x` 接口仅返回 `autoEmailMasked` 脱敏字段）。
3. **搜索受限健康状态感知与智能调度**：
   - 实测部分账号在公开搜索接口返回 `ProductDisabled / DenySuspendedUsers`（无法使用 SearchTimeline），但仍能拉取个人关注流或博主主页；另有独立采集号处于搜索正常状态。
   - 调度器根据 `searchStatus`（`ok` / `restricted` / `unknown`）分层调度：公开搜索优先派发搜索正常的采集号，抓包或批量校验遇到受限或恢复时动态刷新 `search_status`。

## 实机联调要点

- 通过 `POST /api/v1/x/accounts/verify-all` 完成存量双号静默探测与回填（不依赖手工重登）：
  - 主号 `default`：自动补全昵称、头像、绑定邮箱（`@gmail.com` 域，已脱敏）并精确识别 `searchStatus = restricted`。
  - 采集号 `acct-da589bf6`：自动补全 `@kategods4yx`、`kate god` 昵称、绑定邮箱（`@gmail.com` 域，已脱敏）与 `searchStatus = ok`。
- 随后实测全网搜 X 通道自动避开受限主号，直接调度搜索正常的采集号 `@kategods4yx` 抓回 26 条推文、提炼 5 条可实操结论（主号请求计数保持不变，采集号递增至 2 次）。
