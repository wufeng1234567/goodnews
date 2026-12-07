# Phase 101 - 代码修改记录

1. `d:\goodnews\goodnews_ts\apps\server\src\services\search\channels.ts` & `d:\goodnews\goodnews_ts\apps\server\src\services\search\web-channels.ts`
   - 新增导出 `inferExactDateFromTextOrUrl(text, url)`，支持提取 `2026年11月21日`、`2026-12-05`、`2026.12.05`、`Dec 4, 2026` 及 URL `/2026/12/05/` 等精确日期，拒绝无具体日的年月串。
   - 在 `zh_guides`、`web` 与 `reddit` 补搜写入条目时自动回填精确日期。
2. `d:\goodnews\goodnews_ts\apps\mcp\src\formatters.ts` & `d:\goodnews\goodnews_ts\apps\mcp\src\tools.ts`
   - `formatLocalTime` 识别纯日期串 `YYYY-MM-DD` 并原样保留，避免臆造 `08:00` 时刻。
   - 新增 `buildSourceCitation` 与人类可读 `platform` 映射，为全部搜索/X 推文/热榜/深读输出统一附带 `platform`、`source`、`publishedDate`、`publishedTime`、`sourceCitation`。
3. `d:\goodnews\goodnews_ts\apps\mcp\src\prompts.ts`、`d:\goodnews\goodnews_ts\apps\mcp\skill\SKILL.md`、`C:\Users\liu\.gemini\config\plugins\goodnews\skills\goodnews-intel\SKILL.md`、`C:\Users\liu\.dsh\skills\goodnews-intel\SKILL.md`、`C:\Users\liu\.gemini\config\plugins\goodnews\rules\AGENTS.md`
   - 升级为「三要素溯源硬规范（禁模糊时间，必写检索平台 + 具体来源 + 精确日期）」。
4. `d:\goodnews\goodnews_ts\apps\server\tests\x-public.test.ts` & `d:\goodnews\goodnews_ts\apps\mcp\tests\mcp-server.test.ts`
   - 补充 `inferExactDateFromTextOrUrl`、纯日期格式化、`platform` 与 `sourceCitation` 单元测试。
