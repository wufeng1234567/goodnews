# Phase 4 计划：Agent 与生成式 UI

时间：2026-11-16
状态：完成

## 目标

1. 自研轻量 tool loop，工具白名单（6 个业务工具）。
2. 8 类事件协议（run_started / status / tool_call / tool_result / text_delta / ui_block / run_finished / error）。
3. SSE 流式推送；会话与运行记录持久化。
4. 前端聊天主页 + 生成式 UI block 渲染 + 手动采集/历史/设置页。

## 任务清单

| #   | 任务                                       | 状态 |
| --- | ------------------------------------------ | ---- |
| 1   | 事件与 UI block 类型                       | 完成 |
| 2   | 6 个业务工具（参数 zod 校验）              | 完成 |
| 3   | AgentRuntime（意图路由、超时、取消）       | 完成 |
| 4   | `POST /agent/runs`（SSE）+ 事件重放 + 取消 | 完成 |
| 5   | 会话列表与详情                             | 完成 |
| 6   | 前端 API 层与 SSE 解析                     | 完成 |
| 7   | useAgentChat（消息、工具、错误、停止）     | 完成 |
| 8   | 聊天页与 BlockRenderer（10 种 block）      | 完成 |
| 9   | 设置页（模型配置 + 掩码 + 测试）           | 完成 |
| 10  | 历史页（筛选 + 详情）                      | 完成 |
| 11  | 手动采集页（表单 + 结果 + 导出）           | 完成 |
| 12  | 自检与端到端验证                           | 完成 |

## 验收

- [x] typecheck / lint / format / test / build 通过
- [x] 63 个测试通过（含 Agent 4 个用例）
- [x] SSE 事件序列实测：run_started → status → tool_call → tool_result → ui_block → text_delta → run_finished
- [x] 未知 block 降级为 JSON 文本
- [x] 工具参数缺失返回 INVALID_ARGUMENT + 用户可读消息
- [ ] LLM 意图路由（首版为规则路由，LLM 增强留后续）
