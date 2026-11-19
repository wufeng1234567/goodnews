# AI 交互摘要（2026-11-17，phase-34）

## 诊断

用户观察到的现象：问「咖啡能延寿十年」，检索却去中国政府网和 Reuters 站内搜索。

根因不是检索式本身，而是**域的固定映射**：

- `DOMAINS` 固定 7 个；
- `CHANNEL_BY_DOMAIN` 把每条检索式强塞进这 7 个域；
- `gov_cn` 与 `fact_check` 无条件追加 `site:`。

健康类断言根本没有对应的来源域，只能被塞进政府网/通讯社。

## 实现

1. 契约：
   - 新增 `DiagnosisTopic`
   - `DiagnosisEntityProfile.topic?`
   - `DiagnosisDomainKey` 新增 `health_official`、`academic`
2. `profile.ts`：新增 `detectTopic`，健康关键词（咖啡/营养/寿命/血压/疫苗…）优先于其他领域。
3. `domains.ts`：
   - `DomainDefinition` 增加 `channel`、`topics`、`strictSite`
   - 新增 `domainsForTopic(topic)`
   - `buildQuery` 只在 `strictSite` 时追加 site:
4. `pipeline/search.ts`：
   - 用 `domainsForTopic(profile.topic)` 取代固定 `DOMAINS`
   - 删除 `CHANNEL_BY_DOMAIN` / `SITE_RESTRICTED`
   - 进度文案带上领域：「正在并行检索 5 个健康类来源域（0/5）」
5. `search-providers/types.ts` + `diagnosis-search-plan` 提示词：新增 `academic` channel，并要求健康/科学类问题优先学术与官方卫生来源。

## 测试调整

- `buildDomainQueries` 增加 `domains` 参数，映射测试改用 policy 域（6 个）。
- 固定 7 域的断言改为 tech 域（4 个）。
- 新增 topic 识别与域过滤断言：
  - 咖啡延寿 → health，域集合含 academic/health_official，不含 gov_cn/reuters
  - 央行降息 → finance
  - 新能源汽车 → tech

## 验证

- `pnpm typecheck` exit 0
- `pnpm exec vitest run`：22 文件 / 154 用例通过
- `pnpm lint` exit 0（2 条既有 warning）
- `pnpm build` exit 0