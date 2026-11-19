# AI 交互摘要（2026-11-19，phase-46）

## 问题定位

- 检索出「蓝字 / 蓝色」的原因不是分词，而是 LLM 在 `diagnosis.search-plan` 阶段把专有名词拆开扩写；
- 现有 `parsePlannedQueries` 只校验 JSON 结构，不校验检索式与实体的相关性；
- `detectTopic` 只有 health/science/tech/policy/finance/general，「教育部 / 白皮书 / 竞赛」被判为 general，于是跑了 Reuters/AP/BBC/YouTube，没跑教育部官网。

## 修复

### 1. education 领域

- `DiagnosisTopic` 新增 `education`；
- `detectTopic` 增加教育关键词：教育、高校、大学、学院、学校、竞赛、学科、招生、学历、学位、留学、考试、白皮书、蓝桥杯、挑战杯、双一流；
- `DiagnosisDomainKey` 新增 `edu_official`，站点 `moe.gov.cn / edu.cn / gov.cn`，只服务 education；
- `fact_check` 也纳入 education。

### 2. 检索式禁止拆词

`diagnosis-search-plan` 提示词新增两条：

- 禁止把专有名词拆成单字，禁止扩写成词义、同义词或无关概念；
- 每条检索式必须指向消息里的实体或陈述，纯词义类 query 丢弃。

### 3. 实体保护过滤

`plan.ts` 新增 `filterQueriesByEntities`：

- 取非时间、长度≥2 的实体名；
- 中文 query 必须包含至少一个实体名，否则丢弃；
- 英文 query 保留（中文实体不会原样出现在英文检索式里）；
- 全部被丢弃时返回空数组，检索阶段回退到规则检索式。

### 4. 禁止无来源绝对断言

`agent.ts` 增加：

> Do not state absolute negatives without a cited source. Avoid "no one", "never", "none" and "cannot" as factual claims. Write "I did not find ..." instead.

对应上一轮回答里「教育部不报销任何竞赛费用」这类无来源判断。

### 5. 审查摘要

`DiagnosisReviewPanel` 的副标题从「3/3 位专家完成审查」改为带统计：

```
3/3 位专家完成审查 · 2 条阻断 · 5 条警告
```

## 验证

- 新增 2 条测试：education 领域与域集合、实体保护过滤；
- `diagnosis-pipeline.test.ts` 28 条通过；
- 全量 25 文件 / 178 用例通过，typecheck / lint / build 全绿。