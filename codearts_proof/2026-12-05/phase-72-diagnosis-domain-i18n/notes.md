# 改动记录（Phase 72）

- `apps/server/src/services/diagnosis/domains.ts`：将 `reuters`、`ap`、`bbc` 来源域 `label` 分别改为 `'路透社'`、`'美联社'`、`'BBC 新闻'`。
- `apps/server/src/services/diagnosis/search.ts`：在 `SOURCE_RULES` 中将 `reuters.com`、`apnews.com`、`bbc.com`/`bbc.co.uk`、`theguardian.com` 展示名改为 `'路透社'`、`'美联社'`、`'BBC 新闻'`、`'卫报'`。
- `apps/server/src/services/diagnosis/points.ts`：将国际议题下 `nextSteps` 中的 `'Reuters 搜索'` 改为 `'路透社搜索'`。
- `apps/web/src/views/diagnose/conclusion.ts`：新增 `DOMAIN_LABEL_ZH` 映射与 `localizeDomainLabel` 辅助函数，在拼装 `unconfirmed` 的「未覆盖来源」提示时兼容翻译旧记录中的 `'Reuters'` / `'AP'` / `'AP News'` / `'BBC'` / `'The Guardian'`。
- `apps/web/tests/diagnosisConclusion.test.ts`：补充断言 `2 类来源未覆盖：路透社、美联社。`，验证历史格式字符串翻译。
