# 实现记录（2026-11-17，phase-35）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `pipeline/types.ts` | `DiagnosisContext.onReview?` |
| `pipeline/run.ts` | `PipelineOptions.onReview` + ctx 注入 |
| `pipeline/review.ts` | 每位 reviewer 完成即回调 |
| `agent/tools.ts` | `ToolContext.onReview?` + analyze 工具透传 |
| `agent/runtime.ts` | 注入 onReview，发送 `review_card` block |
| `agent/events.ts` | `UI_BLOCK_TYPES` 增加 `review_card` |
| `apps/web/src/types/agent.ts` | `UiBlockType` 增加 `review_card` |
| `apps/web/src/views/chat/components/BlockRenderer.vue` | 单个专家卡渲染与样式 |
| `apps/web/src/views/diagnose/components/PointCard.vue` | 「自查」链接 |
| `apps/web/src/views/diagnose/index.vue` | 「待核实线索」→「自查清单」 |
| `tests/diagnosis-pipeline.test.ts` | onReview 回调测试 |
| `tests/function-calling.test.ts` | review_card 转发测试 |

## 二、为什么用 ui_block 而不是新事件

`ui_block` 已经是「可选渲染单元」的通用协议，前端按 parts 顺序渲染。新增 `review_card` 只是多一个渲染分支，不需要改 SSE 解析、历史回放或消息结构。

## 三、为什么默认折叠

三位专家可能各出 5–7 条意见，全部展开会把消息拉得很长。标题里已给出「N 条意见」，用户按需点开，符合「可点击查看」。

## 四、为什么自查用观点摘要而不是实体

实体往往是机构名或数字，搜出来是泛结果；观点摘要本身就是一句话断言，用它搜索更接近用户想核实的对象。

## 五、坑

1. `events.ts` 与前端 `types/agent.ts` 各有一份 `UiBlockType` 联合，必须同步，否则 `review_card` 在服务端类型里不存在、runtime 报 TS2322。
2. `PointCard` 原来直接 `defineProps` 不取变量，加 computed 必须改成 `const props = defineProps(...)`。
3. 外部格式化进程反复 touch 文件，多次 edit 报「已被修改」，重新 read 后重试即可。