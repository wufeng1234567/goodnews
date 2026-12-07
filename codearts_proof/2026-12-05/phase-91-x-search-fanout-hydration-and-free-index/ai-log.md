# AI 交互摘要（Phase 91）

## 1. 会话 `862e8892-cf26-45aa-9e6c-4a1d549461b5` 根因诊断
1. **前端为何仅见 1 条 X 推文**：
   - 后端实际召回 2 条（`@xmglab` 网页补搜 + `@zhuxufng154415` 本地博主库），但大模型综合阶段将 `@zhuxufng154415` 的 0 刀免费试用教程误列入 `resellerUrls`，在 `service.ts` 被置为 `isAdOrReseller: true`，随后被前端默认 `hideAds` 隐藏，导致页面只剩 1 条。
2. **全网无号检索为何整体召回天花板低**：
   - 本地 16 位免登录重点博主仅有 4 位抓过推文（4/16）；
   - 公网直爬 `www.bing.com` / `cn.bing.com` 触发 CAPTCHA，`search.brave.com` 返回 429，Google News RSS 不索引推文；
   - 仅用单组 5 词长串问网关内置 `web_search` 只能吐 1~2 条。

## 2. 方案 B 架构升级（4 段式无号检索漏斗）
1. **Stage 1：高精度本地重点博主库扩面预热与去噪**：
   - 将预设 16 位免登录博主全量预热（`16/16` 成功入库 `228` 条推文）。
   - 修复 `queryLocalBloggerPool`：对 `24h`/`7d` 查询按 `90d` 取数再排优供后续多样化放宽使用；不再把 `blogger_handle` 拼入关键词匹配文本（杜绝 `@GoogleDeepMind` 发 `#NeurIPS2026` 被 `Google` 关键词误召回）；3 词以上查询要求内容命中至少 2 词。
2. **Stage 2A：可选免费层搜索索引 API（Serper / Brave / Tavily / 本地 SearXNG）**：
   - 加密存储免费层 API Key 或本地 SearXNG URL，支持设置页下拉选择、掩码/清空与连通探测，并在检索时并发 3 组短词 `site:x.com/status` 批量召回 10~20+ 推文链接。
3. **Stage 2B：无引号多视角短词内置 Fan-out**：
   - `buildXFanoutQueries` 去除双引号与 `OR` 算子以避开本地回环网关长耗时阻塞，拆分英文产品词、学生/羊毛角及中文双语短词并发/限流兜底。
4. **Stage 3：FxEmbed 轻量回水 + 广告误杀物理兜底**：
   - 新增 `fetchFxEmbedTweetSummary` 对网页/索引发现的 `/status/` 链接并发补齐全文、真实发布时间与点赞/转发数。
   - 收紧 `synthesizer.ts` 提示词并增加 `hasExplicitCommercialCue` 强商业词校验，禁止 LLM 误藏博主库与免费教程条目。
