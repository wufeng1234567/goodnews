# AI 交互摘要（2026-11-19，phase-47）

## 链路设计

```
diagnosis-search-plan（模型输出 claimIndex）
  → PlannedQuery.claimIndex
  → buildDomainQueries 返回 { text, claimIndex }
  → runDomain 把 claimIndex 打到 DomainHit
  → buildPoints 透传到 DiagnosisPoint
  → 前端 PointCard 显示「陈述 #N」
```

## 实现要点

1. **提示词**：JSON 结构增加 `claimIndex`，并说明「0-based，多陈述时才填，整段检索可省略」。
2. **解析**：`parsePlannedQueries` 只接受非负整数，其他值一律视为 undefined。
3. **域分配**：`buildDomainQueries` 的返回值从字符串改为 `DomainQuery` 对象，保留 `picked.claimIndex`。
4. **检索**：`runDomain` 用 `query.text` 检索，命中时把 `query.claimIndex` 打到每条 hit。
5. **观点**：`buildPoints` 把 `hit.claimIndex` 透传到观点。
6. **展示**：观点卡头部显示「陈述 #N」（N = index + 1）。

## 兼容性

- `claimIndex` 全部是可选的；
- 旧卡片没有该字段，前端 `v-if` 不渲染；
- 规则检索式（`buildQuery`）没有 claimIndex，命中不带归属。

## 验证

- 全量 25 文件 / 178 用例通过；
- `typecheck / lint / build` 全绿；
- 子代理复核中（结论见 notes 的复核记录）。