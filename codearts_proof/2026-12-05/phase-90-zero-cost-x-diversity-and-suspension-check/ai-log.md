# AI 交互摘要（Phase 90）

## 1. 核心目标与关键技术决策
1. **彻底移除付费第三方 X 搜索 API**
   - 用户拒绝为第三方 X API 付费，明确要求全零成本免登录方案。
   - 决策：删除付费客户端 `third-party-search.ts`，并将 `@goodnews/contracts`、`XSearchApiConfigService` 及前端设置卡片切换为纯零成本配置（`mode: 'zero_login'` + 可选 `allowLocalCookieFallback`）。
2. **修复检索结果单博主霸屏与近时段补搜误杀**
   - 问题排查：检索 `39ee778a-6470-4a03-997f-31a93f23e9ca` 当时开发库仅存 1 位博主（`zhuxufng154415`），且后续补搜在 `24h` 严格窗口下因局部匹配 `1` 条命中而被 `filterWithEvergreenFallback` 误丢弃；此外实测发现直接搜 `site:x.com <多词>` 在网关内置联网下经常返回 `0` 命中，而 `site:x.com/status <terms>` 可稳定召回真实多作者推文。
   - 决策：
     - 在 `x-channel-fallback.ts` 中限制本地博主库单博主最多贡献 `3` 条，且当命中不同博主少于 `2` 位或总条数 `< 4` 时自动触发 `site:x.com/status` 优先 + `site:x.com` 精简兜底的网页补搜；
     - 在 `llm-web-search.ts` 支持 `x.com` 与 `twitter.com` 域名互认；
     - 在 `service.ts` 新增 `filterXItemsWithDiversityFallback`，在 `24h`/`7d` 下保留多博主与 `X · 网页补搜` 补充条目，并依据最终留存条目重算 `stat.message`。
3. **扩充免登录高价值博主库与推荐包导入**
   - 创建 `presets.ts` 收录 16 位免登录可达的科技/AI/官方/羊毛博主预设并在非测试环境首次自动注入；调整 `fxembed.ts`（3 次重试退避）与 `capture-public.ts`（并发 2 + 300ms 间隔）；前端 `XBloggerManagerModal.vue` 新增「免登录推荐」页签支持分组筛选与一键导入。
4. **X 账号冻结全链路识别与隔离（含实机盲区排查）**
   - 初期方案涵盖 SQLite v20 `suspended` 约束迁移、REST/GraphQL 载荷错误码与页内横幅探测；但实机调用 `/api/v1/x/accounts/verify-all` 复测发现：已登录的被冻结 X 账号在 `UserByScreenName` 仍返回 HTTP 200，且遗留 REST 接口仅返回 404 code 34，导致原本仍判为 `ready` + 搜索受限。
   - 通过只读探针交叉验证公开端行为后确认：`https://api.fxtwitter.com/<handle>` 对冻结账号固定返回 `404` + `message: "User is suspended"`（而活跃账号返回 `200 OK`，不存在账号返回 `200 { hasUser: false }`）。据此在 `x-suspension.ts` 增加 `detectFxEmbedUserSuspended` / `probeFxEmbedHandleSuspended` 并接入 `XAccountService.verifyAccount` 与 `verifyXAccountSession`，实机复测立即准确标为 `suspended`。
