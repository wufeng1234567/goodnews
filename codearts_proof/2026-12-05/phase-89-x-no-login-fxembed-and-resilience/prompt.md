# Phase 89 - X 免登录采集（FxEmbed）与无号容灾方案落地

- **时间**：2026-12-05
- **任务类型**：开发与架构改造
- **背景**：本地登录的两个 X 测试号（`<x_account_1>`、`<x_account_2>`）均已被平台冻结；结合 Phase 87/88 调研并经用户确认，对 `goodnews_ts` 进行彻底「去账号化」改造：
  1. 「关注博主」与单条 X 链接读取默认走零登录公开接口 FxEmbed v2（`api.fxtwitter.com`）+ `vxtwitter` + `syndication` 互备；
  2. 「全网搜」X 通道与 `/settings` 支持可选第三方只读 X API（`TwitterAPI.io` / `SocialData.tools`），无 Key 时默认走「本地重点博主库匹配 + `site:x.com` 网页降级补搜」，不再默认碰本地 X 账号 Cookie；
  3. 对本地模型网关（`127.0.0.1:3425`）的 `llmWebSearchProvider.search` 调用增加排队限流，修复多路并发导致的超时饥饿。

## 用户原始 Prompt

> md  两个号都被冻结了
> github上面有相关的方案吗 要还有维护的 搜索一下啊
> ok
