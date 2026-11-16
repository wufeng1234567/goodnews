# Phase 6 笔记：智能体补全与三平台采集

时间：2026-11-16

## 1. 平台能力矩阵（如实）

| 平台 | 详情 | 一级评论 | 楼中楼 | 登录态 | 限制 |
|------|------|----------|--------|--------|------|
| Bilibili | 可用 | 可用 | 可用 | Cookie 可选 | 深翻页需 Cookie，可能触发 412 |
| 抖音 | **不可用（AUTH_REQUIRED）** | **可用（匿名）** | **可用（需 sessionid）** | Cookie 加密存储 | 详情需 secsdk localStorage 密钥，Cookie 不含 |
| 小红书 | **不可用（CAPABILITY_UNAVAILABLE）** | 不可用 | 不可用 | Cookie + xsec_token 加密存储 | Web API 需页面生成的 x-s/x-t 签名 |

> 不伪造成功：抖音详情、小红书全链路均返回明确错误码与原因。

## 2. 后端实现

```text
apps/server/src/
  collectors/douyin.ts        # ttwid、一级评论分页、楼中楼、解析
  collectors/xiaohongshu.ts   # URL/xsec_token 解析 + 明确降级
  services/comments/service.ts# 三平台分发、内容占位与 warnings
  services/comments/job-runner.ts # cursor 持久化 + resume
  agent/runtime.ts            # 多步规划、会话 input_text、事件持久化
  api/routes/agent.ts         # /agent/sessions/:id 返回 inputText + events
  api/routes/comments.ts      # /comments/jobs/:id/resume
  vendor/douyin_js/           # 抖音 secsdk 签名资源（只读参考，已 gitignore 于 lint）
```

## 3. 关键决策

| 决策 | 理由 |
|------|------|
| 抖音一级评论用匿名 ttwid + `a_bogus=1` | 旧版验证可行；不需要登录 |
| 抖音详情不伪造 | 纯 Cookie 缺 secsdk localStorage，无法签名 |
| 小红书明确不可用 | 旧版依赖 Playwright 页面上下文，纯 HTTP 无签名实现 |
| 抖音内容标题使用 `抖音视频 {aweme_id}` + warning | 详情不可得时不伪造标题，同时保证列表可识别 |
| 任务 cursor 存 input + nextCursor | 支持断点继续；评论 UNIQUE 去重避免重复 |
| 多步规划用确定性规则 | 无 LLM 也可用；只有明确 URL + 多意图才串步骤 |
| 会话恢复靠 `input_text` + `steps_json` | 不改消息表即可回放；migration 002 加列 |

## 4. 前端实现

| 位置 | 内容 |
|------|------|
| `views/settings/components/PlatformAuthCard.vue` | 三平台 Cookie/xsec_token 导入、掩码、清除 |
| `views/settings/composables/usePlatformCreds.ts` | 登录态加载/保存/删除 |
| `composables/useAgentChat.ts` | `loadSession`、`retry` |
| `views/chat/components/MessageBubble.vue` | 错误消息下方“重试” |
| `views/chat/index.vue` | 监听 `goodnews:switch-session`，恢复消息流 |

## 5. 自检与实测

```text
pnpm typecheck   EXIT=0
pnpm lint        EXIT=0
pnpm test        14 文件 / 80 用例通过
pnpm build       EXIT=0

真实多步（B 站 BV13ysJ63Eio）：
tools   collect_comments -> evaluate_content -> export_report
blocks  comment_table, evaluation_card, export_card
errors  none

会话恢复：
GET /agent/sessions        -> 2 条
GET /agent/sessions/:id    -> inputText 完整、events=19、status=completed
```

## 6. 已知限制

- 抖音详情与楼中楼需要用户导入包含 `sessionid` 的 Cookie；详情还缺 secsdk localStorage（当前不支持导入）。
- 小红书未启用采集，仅保存登录态。
- 多步规划是规则实现，复杂自然语言仍需后续接入 LLM 规划。
- 导出仍为主线程分批；25 万条压测未做。
- vendor 混淆 JS 已加入 eslint/prettier 忽略，避免被格式化破坏。
## 7. 独立复核与 P1 修复（20:15）

子代理复核：无 P0，10 项 P1，已全部修复。

- 事件持久化改为按条数截断，保证 JSON 合法；
- 前端携带并复用 `sessionId`，会话可追加；
- 恢复历史时跳过 `status`，不污染运行状态条；
- `resume` 增加状态机限制；
- 取消通过 `signal` + SSE 连接关闭传导到底层采集；
- 业务错误码不再被吞成 `INTERNAL`（新增 API 测试：小红书 409）；
- 抖音页内截断不推进 cursor；非 JSON 响应映射为 `PLATFORM_BLOCKED`；楼中楼异常降级 warning；
- 运行中按进度持久化 cursor，中断后可 resume。

复测：`typecheck / lint / build` 全绿，82 个测试通过。
## 8. 流式输出与思考/回复分离

- 后端新增 `apps/server/src/services/llm/client.ts`：OpenAI-compatible SSE，
  同时解析 `delta.reasoning_content`（深度思考）与 `delta.content`（正式回复）。
- Agent 的对话分支改为 LLM 流式：
  - `reasoning_delta` 逐段推送思考内容；
  - `reasoning_done` 在收口时带上耗时（秒）；
  - `text_delta` 逐段推送正式回复；
  - 无 API Key 时回退到固定能力说明，保证功能可用。
- 前端新增 `ReasoningBlock.vue`：
  - 运行中默认展开，显示“深度思考中…” + 实时推理正文 + “实时”标签；
  - 结束后自动折叠为“已深度思考 X 秒”，点击可展开/收起；
  - 用户手动操作后不再自动折叠。
- 模型名不再硬编码：统一从 `/models` 配置读取；按 DeepSeek 官方文档使用
  `deepseek-flash`，Base URL 为 `https://api.deepseek.com`。该模型默认开启思考模式，
  会返回 `reasoning_content` 供思考块渲染。

实测一次对话 run：

```text
reasoning_delta 51 段 / 92 字
text_delta      162 段 / 288 字
reasoning_done  secs=2
```

思考内容与正式回复完全分开推送，前端分别渲染。