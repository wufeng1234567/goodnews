# 实现记录（2026-11-17，phase-37）

## 一、改动

| 文件 | 改动 |
|---|---|
| `apps/server/src/services/llm/prompts/agent.ts` | 新增 `Tone and wording` 段；强化「不要复述工具摘要」 |
| `apps/server/tests/__snapshots__/prompts.test.ts.snap` | 按新正文更新 |

`agent.ts` 新增内容要点：

```
Tone and wording:
- Write like an analyst summarising what was found, not like a reviewer grading an exam.
- The reviewer agents are internal quality checks. Their findings are notes for the user, not a verdict on the claim.
- Never say a claim "failed", "did not pass", "did not meet the standard", "was rejected", or any equivalent judgement. Also do not describe this turn as "why it did not pass".
- Prefer neutral phrasing: "no primary source was located", "only secondary reposts were found", "the analysis is inconclusive until an original link is provided".
- When evidence is missing, close with what the user can provide or check. Do not grade the claim and do not grade the user's question.
- Keep the structure light: a short answer first, then the evidence that was found, then what is missing and what would help.
```

## 二、为什么改提示词而不是改工具文案

- 全仓搜索确认代码里没有「通不过」，工具返回的 headline 本身是中性的（「未检索到可追溯来源，需人工确认」）；
- 问题是模型把内部审查概念外化成对用户的判定，属于生成层问题；
- 改工具文案只能改一句话，模型换一种说法仍会出现同类表达；提示词约束才能覆盖「failed / rejected / 不达标」这一整类措辞。

## 三、为什么要求「不复述工具摘要」

`analyze_information` 的 summary 是卡片 headline。模型直接复述会得到两句干巴巴的结论，再自己加一句「这次通不过」来解释。要求用自己的话重写，能避免这种拼接感。

## 四、坑

1. 提示词改动会触发快照失败（1 failed + 多个 obsolete），必须 `vitest run -u` 更新，不能手改快照。
2. 语气类约束只靠静态测试无法验证，必须跑一次真实对话；本次用真实 Agent 跑「四天工作制试点」确认输出不再含判定式表达。

## 五、未覆盖

- 其他语言（英文提问）下的语气没有单独实测，但同一段规则对中英文都适用；
- 如果模型仍在个别场景下说出「不通过」，可以继续往规则里加更具体的反例。