# 实现记录（2026-11-17，phase-34）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `packages/contracts/src/diagnosis.ts` | `DiagnosisTopic`、`profile.topic?`、两个新 DomainKey |
| `services/diagnosis/profile.ts` | `detectTopic` + 关键词表 |
| `services/diagnosis/domains.ts` | 域定义增加 channel/topics/strictSite，新增 `domainsForTopic` |
| `services/diagnosis/pipeline/search.ts` | 按 topic 选域，删除固定映射表 |
| `services/diagnosis/pipeline/plan.ts` | SearchChannel 增加 academic |
| `services/diagnosis/search-providers/types.ts` | SearchChannel 增加 academic |
| `services/llm/prompts/diagnosis-search-plan.ts` | channel 枚举与健康类优先规则 |
| `apps/web/src/api/resources.ts` | 前端 profile.topic |
| `tests/diagnosis-pipeline.test.ts` | 域数与 topic 断言 |

## 二、域与领域的映射

| 域 | channel | 适用领域 | strictSite |
|---|---|---|---|
| gov_cn | official | policy | 是 |
| health_official | official | health | 是 |
| academic | academic | health, science | 是 |
| bing_zh | media | 全部 | 否 |
| reuters | wire | policy/finance/tech/science/general | 是 |
| ap | wire | 同上 | 是 |
| bbc | media | policy/finance/tech/science/health/general | 是 |
| youtube | social | general | 是 |
| fact_check | factcheck | health/science/policy/general | 是 |

## 三、为什么用启发式而不是让 LLM 判断 topic

- topic 只影响「跑哪些域」，判断错误成本低（最坏是多跑或少跑一个域）；
- 启发式零额外延迟、零 token，且可测试；
- 如果以后需要更精细，可以让 `diagnosis.search-plan` 直接输出 topic，再回写 profile。

## 四、为什么保留 general 兜底

`domainsForTopic` 在匹配为空时回退 general 域集合，避免某个新 topic 忘了配置导致零检索。

## 五、坑

1. **新增 DomainKey 会打破 `Record<DiagnosisDomainKey, ...>`**：原 `CHANNEL_BY_DOMAIN` 必须删除，改为域自带 `channel`。
2. **`buildDomainQueries` 签名变化**：测试与调用方都要传 domains。
3. **测试文本的 topic 变了**：`新能源汽车产量` 被判为 tech，域数从 7 变 4，原有 7 域断言全部要改。
4. **strictSite 语义**：以前是「哪些 key 加 site:」，现在是「域自己声明」，Bing 中文因此彻底不加，检索式更宽。

## 六、后续可优化

- 健康类还可以加 `site:mayoclinic.org`、`site:health.harvard.edu` 等科普权威站点。
- 学术域可区分「系统综述优先」与「原始研究」，目前混在一起。
- topic 可以由 LLM 输出后与启发式取交集，提升边界案例准确率。