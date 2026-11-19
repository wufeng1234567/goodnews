# 实现记录（2026-11-19，phase-56）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/server/src/services/diagnosis/search-providers/html-engines.ts` | 新增 `filterRelevantHits`：词典/色值域名黑名单、`site:` 域校验、中文 2-gram 命中 |
| `apps/server/src/services/diagnosis/pipeline/align.ts` | 证据按 `point.claimIndex` 归属到对应 claim，不再全部挂 `claims[0]` |
| `apps/server/src/services/diagnosis/pipeline/review.ts` | `humanize` 替换内部英文标识符；`mergeFindings` 合并同类问题、去重 |
| `apps/server/src/services/llm/prompts/reviewer-*.ts` | 增加「简体中文、禁用内部字段名、检索失败只报一次」规则 |
| `apps/server/src/services/llm/prompts/agent.ts` | 推理用中文；回复按「能确认/待确认/查不到/下一步」组织；检索失败不得当结论 |
| `apps/server/src/api/routes/agent.ts` | 新增 `DELETE /agent/sessions/:id` |
| `apps/web/src/api/resources.ts` | `deleteAgentSession`；审查标签改为「来源核对 / 出处与时间 / 反方挑错」，严重度改为「严重/注意/提示」 |
| `apps/web/src/components/SessionList.vue` | 新增：会话列表 + 搜索 + 右键菜单（复制 ID / 删除） |
| `apps/web/src/components/AppSidebar.vue` | 会话列表改为引用 `SessionList`，删除迁移走的逻辑与样式 |
| `apps/web/src/views/chat/components/BlockRenderer.vue` | 热榜未命中时显示空态，不再展示无关条目 |
| `apps/server/tests/search-filter.test.ts` | 新增 4 条检索闸测试 |
| `apps/server/tests/session-delete.test.ts` | 新增 2 条删除会话测试 |
| `apps/server/tests/search-providers.test.ts` | mock 标题改为含查询词，适配相关性闸 |
| `apps/server/tests/diagnosis-pipeline.test.ts` | 证据归属断言改为「指向已有 claim 或 null」 |

## 二、关键设计

### 检索闸为什么用 2-gram

- 没有中文分词器，不能按词判断；
- 取 query 中所有中文 2-gram（「蓝桥」「桥杯」「教育」「育部」…），要求标题或摘要命中至少一个；
- 「蓝」字释义页不含「蓝桥」，会被丢弃；高校页面含「蓝桥杯」，会保留。

### 为什么只过滤兜底引擎

`deepseek-tools`（官方搜索）在 RUN 1 返回的结果是正常的 edu.cn 页面，加闸反而可能误杀。质量闸只作用于 `html-engines` 兜底路径。

### 审查意见合并规则

- `retrieval_off_topic` / `off_topic_source` / `off_topic_sources` / `off_topic_retrieval` 归为一类；
- 逐来源上报的合并成一条「本次有 N 条来源与问题无关」；
- 其余按 `code + target + message 前 40 字` 去重。

### 右键菜单

- 右键会话项弹出自定义菜单（非浏览器原生），定位跟随鼠标并限制在视口内；
- 「复制会话 ID」走 `navigator.clipboard`，失败时退回 `window.prompt` 供手动复制；
- 「删除会话」二次确认后调用 `DELETE /agent/sessions/:id`，外键 CASCADE 删除消息与文件索引；
- 删除的是当前会话时自动新建对话。

## 三、坑与修复

1. **中文 prompt 触发「提示词必须全英文」测试**
   - 在 `agent.ts` 里写了中文示例，`prompts.test.ts` 直接失败；
   - 改为英文描述（`Use plain Chinese in the final answer...`），保持系统提示词全英文。
2. **相关性闸误伤测试 mock**
   - `search-providers.test.ts` 的 mock 标题是「示例标题」，不含 query 的 2-gram，被过滤后缓存测试失败；
   - 把 mock 标题改为「新能源汽车产量创新高」。
3. **`AppSidebar.vue` 超 `max-lines: 700`**
   - 加右键菜单后到 828 行；
   - 抽出 `SessionList.vue`（列表 + 搜索 + 菜单 + toast），AppSidebar 降到 518 行。
4. **`align` 改动导致断言变化**
   - 原测试断言「全部证据挂 claims[0]」，与新语义冲突；
   - 改为「每条证据指向已有 claim 或 null」。
5. **删除会话依赖外键级联**
   - 测试同时断言 `agent_sessions` 与 `agent_messages` 都被清空，验证 CASCADE 生效。

## 四、验证

- 全量：33 个测试文件 / 221 条用例通过；
- 新增：检索闸 4 条、删除会话 2 条；
- `pnpm lint` 0 error（2 条改动前已存在的 warning）；
- `pnpm build` 成功，产物中含「复制会话 ID」。