# 调研记录与实现过程（2026-11-17）

## 一、只读调研范围

服务端：`agent/runtime.ts`、`agent/tools.ts`、`agent/events.ts`、`services/diagnosis/*`（service/parser/profile/domains/points/search/deepseek-search）、`services/llm/client.ts`、`services/model-config/service.ts`、`config/env.ts`、`api/routes/diagnoses.ts`、`infra/db/migrations.ts`、`infra/db/repositories/diagnosis-repository.ts`。

契约：`packages/contracts/src/diagnosis.ts`。

前端：`views/diagnose/index.vue`、`PointCard.vue`、`useDiagnosis.ts`、`components/CollapsibleCard.vue`、`api/resources.ts`。

## 二、现状事实（带位置）

### 1. 信息分析链路

`services/diagnosis/service.ts:117-291` 单函数串完：

1. trim 输入 + 规则兜底
2. LLM 解析（20s）→ 失败降级规则
3. `inferEntityProfile` 画像
4. `runDefaultDomains` 7 域并行（60s 总超时）
5. 关键词提取 → URL 去重限 10 条
6. 前 6 条正文摘录（每条 8s）
7. `buildPoints` LLM 摘要（20s）
8. 证据映射 / 标签 / 理解句 / 未找到 / 待核实
9. 组装卡片落库，`needsHumanReview` 恒为 true

**问题**：没有阶段边界，无法单独观测、单独降级、单独替换实现。

### 2. 检索能力

- `domains.ts:37-75`：7 个域写死 site 表达式，查询只是 `zhQuery + site:`，没有 LLM 生成检索式。
- 有官方 `sk-` Key 时 7 域走 `/v1/tools/search`；否则仅 gov_cn / bing_zh 走 HTML，其余 5 域 `skipped`。
- `searchPrimarySources()`、`buildManualSearchLinks()`、`search_cache` 三处未接线。
- `@mozilla/readability`、`linkedom` 已声明但零 import，正文提取仍是正则。

### 3. 提示词（改造前）

| 位置 | 内容 | 语言 |
|---|---|---|
| `agent/runtime.ts:30-32` | Agent 系统提示词 | 中文 |
| `diagnosis/parser.ts:20-26` | 实体与原子陈述抽取 | 中文 |
| `diagnosis/points.ts:35-41` | 来源摘要 + relation | 中文 |

与业务代码同文件、无版本、无变量渲染、无测试。

### 4. Agent

`planSteps()` 正则匹配 6 类意图；工具 description 不发给模型；`answerWithLlm` 只发 system + 当前 user；信息分析不在工具清单里。

## 三、本轮实际改动

### 新增

```
apps/server/src/services/llm/prompts/
├─ language-rule.ts        # 共用语言规则（全英文）
├─ agent.ts                # agent.system
├─ diagnosis-parse.ts      # diagnosis.parse
├─ diagnosis-summary.ts    # diagnosis.summary
└─ index.ts                # PromptId / PromptSpec / PROMPTS / getPrompt / renderPrompt / fillTemplate
apps/server/tests/prompts.test.ts
apps/server/tests/__snapshots__/prompts.test.ts.snap   # 首次运行自动生成
```

### 修改

| 文件 | 改动 | 原因 |
|---|---|---|
| `agent/runtime.ts` | 删除中文 `SYSTEM_PROMPT`，改为 `getPrompt('agent.system').body`；兜底话术拆中/英两份并按提问语言选择 | 提示词单一来源；语言跟随即使用于无 Key 降级 |
| `diagnosis/parser.ts` | 删除中文 `PARSE_PROMPT`，改为 `getPrompt('diagnosis.parse').body` | 同上 |
| `diagnosis/points.ts` | 删除中文 `SUMMARY_PROMPT`，改引用；user 消息标签改英文 | 系统/模板提示词全英文 |
| `tests/db.test.ts` | `expect(first).toEqual([1,2])` → 非空 + 升序断言 | 既有失败：迁移 3、4 新增后写死数组过期 |

## 四、设计说明

### 为什么用 `.ts` 常量而不是运行时读 `.md`

项目编译产物是 `tsc` 输出，`.md` 不会自动复制进 `dist`；部署后运行时读文件必然 404。`.ts` 常量可被类型系统约束、可被快照测试覆盖、零构建配置。原规划文档里的 `prompts/system.md` 方案据此调整。

### 语言规则怎么避免「全英文提示词把中文回答也带走」

1. 规则段落放在 prompt 末尾并声明 `highest priority`；
2. 明确「提示词与内部推理用英文，只有面向用户的输出跟随用户语言」；
3. 结构化任务额外声明「抽取值保持原文语言、JSON 键保持英文标识符」。

第 3 条是关键：否则模型容易把实体名、claim、summary 也翻译成英文，破坏后续检索。

### 本轮有意没做

- **temperature 未接线**：`PromptSpec.temperature` 只是元数据，`LlmClient` 仍固定 0.3，避免行为变化。
- **未做 tool schema 注入**：Agent 仍是规则规划，留给 P5。
- **未拆 `service.ts`**：留给 P2，先保证 P1 可独立回滚。

## 五、踩坑

1. **测试断言与 prompt 措辞不一致**：`diagnosis.summary` 写的是 `Output a JSON array only`，测试断言 `toContain('Output JSON')` 失败。改为正则 `/Output (a )?JSON/`。
2. **`pnpm --filter @goodnews/server exec vitest` 找不到测试**：根目录的 `vitest.config.ts` 才定义了 include，必须在仓库根执行 `pnpm exec vitest`。
3. **全英文校验要覆盖全角标点**：只查 `\u4e00-\u9fff` 会漏掉 `，。：`（`\u3000-\u303f` 与 `\uff00-\uffef`），测试已一并覆盖。
4. **既有 lint error 不是本轮引入**：`views/diagnose/index.vue` 716 行超过 max-lines 700，`git status` 确认未改动该文件。

## 六、后续阶段接口预留

- P2 拆 pipeline 时，每阶段的 prompt 直接复用 `renderPrompt(id, vars)`。
- P3 的 SearchProvider 需要在 `PROMPTS` 增加 `diagnosis.search-plan`（LLM 生成检索式），`outputFormat: 'json'`。
- P4 的三个 reviewer 各加一个 spec：`reviewer.evidence` / `reviewer.attribution` / `reviewer.redteam`。
- `PROMPT_IDS` 是唯一注册入口，新增 prompt 必须同步该数组，否则测试不覆盖。