# P3 阶段记录（2026-11-17）

来源：`/goal` 的 Done when 第 1–4 条。

## 目标

1. 新增 `search-providers/` provider 链（deepseek-tools / html-engines / manual-links）。
2. plan 阶段用 LLM 生成检索式，非法输出回退规则检索式。
3. search 阶段改走 provider 链，接线 `search_cache`（TTL 1h）。
4. `/capabilities` 暴露 `search.providers` 与 `search.activeProvider`。

## 约束

- 不新增依赖。
- `DiagnosisDomainKey` 保持 7 个值，LLM 检索式必须映射回这 7 个域。
- 有官方 sk- Key 走官方 search，无 Key 回退 HTML，两条路径都要有测试或可复现说明。
- 每阶段完成立即补 codearts_proof。