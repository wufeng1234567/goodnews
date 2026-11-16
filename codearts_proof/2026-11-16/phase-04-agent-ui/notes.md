# Phase 4 笔记：Agent 运行时与前端

时间：2026-11-16

## 1. Agent 结构

```text
apps/server/src/agent/
  events.ts     # AgentEvent / UiBlock / Stage
  tools.ts      # 6 个白名单工具 + zod 参数 + 结果 block
  runtime.ts    # 意图路由、超时、取消、持久化、事件发送
apps/server/src/api/routes/agent.ts  # SSE / 重放 / 取消 / 会话
```

工具：`collect_comments`、`fetch_hot`、`evaluate_content`、`export_report`、`history_query`、`model_config`。

## 2. 关键决策

| 决策                                       | 理由                                                        |
| ------------------------------------------ | ----------------------------------------------------------- |
| 首版用规则路由（关键词 + URL），不依赖 LLM | 无 Key 也能完整体验；行为确定、可测试；LLM 路由作为后续增强 |
| 工具全部调用 service，不直连 DB            | 双入口复用同一实现                                          |
| 每个工具内 zod 校验参数                    | 参数错误在工具层就返回结构化错误，不进入执行                |
| 工具超时 60s + AbortController             | 符合错误与重试策略；取消能真正中断请求                      |
| 事件写库 `agent_runs.steps_json`           | 支持 `/agent/runs/:id/events` 重放与审计                    |
| 前端只解析 SSE，不做业务判断               | 逻辑集中在后端，前端只渲染                                  |
| 未知 block 渲染为 JSON 文本                | 满足“未知 block 降级，不白屏”                               |

## 3. 前端结构

```text
apps/web/src/
  api/client.ts          # fetch 封装 + ApiRequestError
  api/agent.ts           # SSE 流解析
  api/resources.ts       # models / history / comments / exports / hot
  composables/useAgentChat.ts
  types/agent.ts
  components/AppSidebar.vue / EmptyState.vue
  views/chat/index.vue + components/{MessageBubble,BlockRenderer,ChatComposer}.vue
  views/collect/index.vue + composables/useCollect.ts
  views/history/index.vue + composables/useHistory.ts
  views/settings/index.vue + composables/useModelConfig.ts
  router/index.ts
```

样式只用 CSS tokens + scoped，无硬编码颜色；块渲染覆盖 answer / tool_status /
comment_table / hot_list / evaluation_card / export_card / source_list /
confirm / error / progress。

## 4. 自检

```text
pnpm typecheck   通过
pnpm lint        0 error 0 warning
pnpm test        11 文件 / 63 用例通过
pnpm build       通过（chat 12.1 kB、index 102 kB，gzip 40 kB）

SSE 实测：
POST /api/v1/agent/runs  {"message":"看一下模型配置"}
-> run_started, status, status, tool_call, status, tool_result, ui_block, status, text_delta, run_finished
```

## 5. 已知边界

- 意图路由是规则实现；复杂多步任务（先采集再评价再导出）尚未串起来，留待 LLM 路由。
- 图谱校验未接入（`graphEnabled=false`），报告固定写“未校验”。
- 图片上传与多模态未实现（Phase 4 未纳入今日范围）。
- 前端未做单元测试（构建与类型检查覆盖）。
