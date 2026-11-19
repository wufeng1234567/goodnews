# 交互摘要（2026-11-19，phase-57）

## 一、可核查性：交给 LLM 判断，而不是关键词表

### 设计

解析提示词新增两个字段：

```json
{"claims":[{"text":"...","verifiability":"public_fact|internal_policy|attributed_statement|explanation","scope":"..."}]}
```

- `public_fact`：可用官方公告、新闻报道、标准、公开数据核查；
- `internal_policy`：某个组织（学校、公司、部门、医院、家庭）内部的报销、审批、考勤、福利规定，公开检索通常查不到；
- `attributed_statement`：某人/某机构说过、决定过、承诺过什么；
- `explanation`：问「为什么变」「机制是什么」，而不是判断单一事实真假。

提示词明确要求「按语义判断，不要匹配词表」，判断不了时用 `public_fact`，并要求把原文提到的组织写进 `scope`，不得编造。

### 生效路径

1. `parser.ts` 兼容字符串与对象两种 claim 格式，非法标签丢弃；
2. `plan.ts` 对 `internal_policy` 的 claim 不生成检索式；
3. `search.ts` 若全部 claim 都是 `internal_policy`，整段跳过外部检索；
4. `assemble.ts` 的 headline 与 notFound 直接说明「N 条属于某组织内部规定，公开检索无法确认，需要该组织提供依据」；
5. 审查 payload 带上 verifiability，三个 reviewer 被要求「不要向内部规定索要公开来源」；
6. 前端「检索轨迹」在对应陈述后显示「组织内部规定（学校），公开查不到」。

### 端到端证据

输入：「学校负责人说蓝桥杯不在教育部白名单了，所以学校不再报销报名费。这是真的吗？教育部白名单里现在还有蓝桥杯吗？」

模型返回三条陈述，分类正确：

```
学校负责人说蓝桥杯不在教育部白名单了  → attributed_statement（scope: 学校）
学校不再报销报名费                    → internal_policy（scope: 学校）
教育部白名单里现在还有蓝桥杯吗         → public_fact（scope: 教育部）
```

卡片 `notFound`：

```
有 1 条属于学校的内部规定，公开检索无法确认，需要你提供正式文件、通知或负责人引用的依据
```

## 二、审查结果回灌

### 问题

`runSearchEvidence` 把 reviewer 搜到的结果只拼进 reviewer 的对话消息，不写回 `ctx`，导致「审查员知道答案、最终回复说查不到」。

### 设计

- `DiagnosisContext.supplementaryEvidence` 收集审查员命中；
- 按 URL 去重（与主检索证据也去重）；
- review 结束后并入 `ctx.evidence`，标记 `origin: 'reviewer'`；
- assemble 把「审查员补充 N 条」写进 notFound，headline 在无观点时提示；
- 前端卡片元信息显示「含审查员补充 N 条」。

### 端到端证据

同一次分析中：

```
evidence: 6   reviewer: 3
notFound: 审查员另外补充了 3 条来源，已计入证据列表，请核对原文
```

审查员自己搜到的 3 条已经进入卡片证据与工具返回，主模型可以直接引用。

## 三、追问复用

### 设计

- 迁移 v7 新增 `diagnosis_snapshots`（session_id + card_json）；
- `analyze_information` 把 `ctx.sessionId` 传给 pipeline；
- pipeline 开始时加载同会话最近一次快照，结束时写入新快照；
- `findReusedClaims` 按归一化文本匹配（相等，或一方包含另一方且长度 ≥ 8），命中则不再为该陈述生成检索式；
- 若全部陈述都命中，search 阶段整体跳过；
- align 把上一轮对应证据克隆进本轮，标记 `origin: 'previous'`；
- headline / notFound 明确写「复用上一轮 N 条证据，请核对是否仍然有效」。

### 验证

1. pipeline 级测试（真实 in-memory DB + mock 检索与观点生成）：第一次正常检索；第二次同一 session、同一陈述：检索次数不增加，`source_retrieval` 为 `skipped`，证据出现 `origin: 'previous'`，headline 含「复用上一轮」。

2. 真实 Agent 会话（同一 sessionId 连发两次相似请求）：

```
FIRST  evidence 12 / previous 0  / retrieval ok
SECOND evidence 12 / previous 12 / retrieval skipped
headline: 本次未检索到新观点，复用上一轮 12 条证据，需核对原文
```

3. 前端截图 `screenshots/reuse-card.png`：headless Chrome 打开 5173、进入该会话后截取，OCR 复核显示「观点 0 条 · 来源 12 条 · 复用上一轮 12 条」。

说明：逐条 claim 匹配在真实会话里不够稳（模型两次解析的措辞不同），最终改为「整题 2-gram 相似度 + 全量复用」，逐条匹配作为兜底。