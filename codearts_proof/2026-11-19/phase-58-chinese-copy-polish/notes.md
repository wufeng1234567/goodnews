# 实现记录（2026-11-19，phase-58）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `packages/contracts/src/diagnosis.ts` | 题型标签：言论核实 / 事实核对 / 综合问题 |
| `apps/server/src/services/diagnosis/points.ts` | 理解句去掉题型名与「按多个时期分别检索」；未找到说明去掉机构名与「检索域」 |
| `apps/server/src/services/diagnosis/pipeline/assemble.ts` | headline 全部分支改为口语化；补充/沿用说明同步 |
| `apps/server/src/services/diagnosis/pipeline/search.ts` | 进度、来源状态、跳过说明、失败说明改为用户语言 |
| `apps/server/src/services/diagnosis/pipeline/fetch.ts` | 「正在抓取正文」→「正在读取原文」 |
| `apps/server/src/services/diagnosis/pipeline/review.ts` | 「专家审查中」→「正在复核」，warnings 改为「需要注意的问题」 |
| `apps/server/src/services/diagnosis/pipeline/run.ts` | 阶段标签全部口语化 |
| `apps/server/src/services/diagnosis/pipeline/align.ts` | 进度与超时标签改为「要点整理」 |
| `apps/web/src/api/resources.ts` | 标签映射：原始文件、事实核查网站、事实核对、综合问题、未找到原始来源 |
| `apps/web/src/views/chat/components/BlockRenderer.vue` | 要点、复核、N 条提示、含补搜、沿用上次、热搜 |
| `apps/web/src/views/diagnose/components/DiagnosisTracePanel.vue` | 搜索过程 / 提到的对象 / 拆出的说法 / 检查项 + 检查项中文映射 |
| `apps/web/src/views/diagnose/index.vue` | 页面说明与状态标签 |
| `apps/web/src/views/diagnose/components/PointList.vue` | 要点卡片、复制要点、空态 |
| `apps/web/src/views/diagnose/components/DiagnosisReviewPanel.vue` | 复核、N 条提示 |
| `apps/web/src/views/chat/components/WikiCard.vue` | 「一手来源」→「原始来源」 |
| `apps/web/src/router/index.ts` | 导航提示 |
| `apps/web/src/views/diagnose/composables/useDiagnosis.ts` | 错误兜底文案 |
| `apps/server/tests/diagnosis-pipeline.test.ts` 等 | 同步新文案断言 |
| `apps/server/src/services/llm/prompts/agent.ts` | 正式回复规则：开门见山给答案、最多四段、不复述卡片内容 |

## 二、为什么一次性统一而不是逐条改

同一个概念在卡片、进度条、审查面板里出现多次。逐条改会出现「要点卡片」和「观点 N 条」并存，用户仍然觉得没优化。先定术语表，再按文件扫一遍，最后用 grep 复查残留。

## 三、坑与修复

1. **7 条测试断言依赖旧文案**
   - headline、进度、来源总结都被测试直接断言；
   - 逐条同步为「要点」「沿用上次」「已搜索 N 类来源」等新文案。
2. **`catch (error)` 改固定文案后变量未使用**
   - ESLint `no-unused-vars` 报 error；
   - 改为 `catch {}`。
3. **卡片数据不会自动更新**
   - headline 在生成时写入 `card_json`，旧会话说的是旧文案；
   - 截图必须用新会话，不能拿旧卡片冒充。
4. **进度文案被测试当作契约**
   - 这次把「正在解析消息并生成检索式」改掉后，测试立刻失败；
   - 说明进度文案实际上是用户可见契约，后续改动要同步测试。

## 四、验证

- 全量：35 个测试文件 / 233 条用例通过；
- 真实会话：第一轮 headline「找到 3 条相关材料，但没有官方原文，建议继续核对」；第二轮「这次没有搜到新的材料，沿用上次查到的 12 条，建议核对原文是否还有效」；
- 截图：`screenshots/diagnosis-copy.png`，DOM 文本「要点 0 条 · 来源 12 条 · 沿用上次 12 条」。