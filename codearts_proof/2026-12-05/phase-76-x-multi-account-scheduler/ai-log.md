# Phase 76 AI 交互摘要

- 日期：2026-12-05
- 主题：X 账号身份明牌展示、多账号 Chrome Profile 隔离与智能抓取调度

## 关键设计与决策
1. **明牌身份与平滑迁移**：
   - 新增 SQLite v15 迁移 `x_multi_accounts`，首次启动自动将旧 `platform_credentials(platform='x')` 迁移为 `id='default'` 主号。
   - 新增 `x-identity.ts`，结合 Cookie `twid`、`Viewer` / `verify_credentials` GraphQL 响应与页面侧栏 DOM，在登录或手动校验后明牌记录 `@handle`、显示昵称、数字用户 ID 与头像；敏感 Cookie / 密码 / PIN 仍保持 AES 加密存储，接口响应不外露明文。
   - 保持 `platform_credentials` 与 `x_accounts` 双向同步，既有 `/platforms/x/*` 路由与测试完全兼容。
2. **多账号完全隔离**：
   - `x-cdp.ts` 中默认账号保留原 `browser-profiles/x` 路径和锁键 `'x'`，新增账号隔离在 `browser-profiles/x/<accountId>`，串行锁按 `x:<accountId>` 隔离，CDP 端口通过 `allocateFreePort()` 动态分配空闲回环端口，彻底消除多窗口或并发无头抓取时的端口与 `SingletonLock` 冲突。
3. **多账号智能调度器 (`XAccountScheduler`)**：
   - **任务分型硬隔离**：`account_bound`（同步指定号关注名单、抓取个人关注流）严格锁定目标账号，不跨号乱切；`public_scrape`（全网搜、外网热点 X 频道、重点博主聚合抓取）进入负载均衡调度池。
   - **角色分流与均衡**：公开抓取优先调度已启用的 `worker` 采集号（按今日请求次数最少 + 最久未使用排序），仅在无健康采集号且开启 `allowMainFallback` 时借用 `main` 主号兜底。
   - **全局并发限流与故障熔断**：默认全局最多 `2` 路并发以保护同机代理 IP；识别 HTTP `429` 触发指数退避冷却（基数 15m -> 30m -> 60m）并将未完成分片回队列切给备用号接力；识别 `401/403` 或登录跳转标记 `expired` 并自动切号重试。
4. **前端入口整合**：
   - 设置页以 `XAccountManager.vue` 替换单账号 X 卡片，支持新增账号、备注内联编辑、主号/采集号角色切换、浏览器登录/人工接管、身份校验、手动恢复健康与调度参数配置。
   - 外网热点工具栏 `GlobalHotAuthPopover.vue` 按钮直接明牌展示当前主号 `@handle` 及可用账号数，弹窗展示多号状态并提供快速校验/恢复/登录入口。
