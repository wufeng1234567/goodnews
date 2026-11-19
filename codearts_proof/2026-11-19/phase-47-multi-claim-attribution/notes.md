# 实现记录（2026-11-19，phase-47）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `search-providers/types.ts` | `PlannedQuery.claimIndex?` |
| `diagnosis/domains.ts` | `DomainHit.claimIndex?` |
| `pipeline/plan.ts` | 解析 claimIndex（非负整数、≤7、兼容数字字符串）；越界丢弃归属 |
| `pipeline/search.ts` | `DomainQuery` 类型；`buildDomainQueries` 返回对象；`runDomain` 透传 |
| `diagnosis/points.ts` | 观点透传 `claimIndex` |
| `packages/contracts/src/diagnosis.ts` | `DiagnosisPoint.claimIndex?` |
| `apps/web/src/api/resources.ts` | 前端类型同步 |
| `PointCard.vue` | 显示「陈述 #N」，增加整数/非负防御 |
| `prompts/diagnosis-search-plan.ts` | 输出 claimIndex，0-based 规则 |
| `tests/diagnosis-pipeline.test.ts` | +2 条 claimIndex 用例；断言改用 `.text` |

## 二、子代理复核与修复

复核发现三个真实问题，已修：

1. **claimIndex 可能指向不存在的陈述**：检索式生成与 claim 切分是两个并行 LLM 调用，编号可能超出 `claims.length`。修复：plan 阶段对越界 claimIndex 丢弃归属（保留检索式本身）。
2. **解析缺上界**：`1e9` 能通过 `Number.isInteger`。修复：上限 7（claims 最多 8 条），并接受 `"1"` 这类数字字符串。
3. **前端 `null !== undefined`**：会渲染成「陈述 #1」。修复：`Number.isInteger && >= 0` 判断。

## 三、已知取舍（复核指出，未改）

1. **URL 去重会把一条命中压成单个 claimIndex**：同一篇报道同时支撑两条陈述时，只保留先遍历到的域的归属。单值模型的结构性限制，后续可改为 `claimIndices?: number[]`。
2. **同 channel 溢出的检索式被丢弃**：official 域只有一个时，第二条 official 检索式不会执行，其陈述没有官方来源归属。属于「不改变检索数量」的边界。
3. **观点截断到 8 条**：多 claim 场景下后序陈述可能整组被裁掉。

## 四、测试

- `parses and bounds claimIndex`：0 / "1" / -1 / 1.5 / 1e9 的解析结果；
- `carries claimIndex into the domain query`：official 检索式的 claimIndex 进入 `edu_official` 域查询对象；
- 全量 180 用例通过。

## 五、坑

1. **`=== undefined` 判断很关键**：`claimIndex = 0` 是最常见的值，任何 `||` 或 truthy 判断都会把它吞掉。
2. **`buildDomainQueries` 返回值类型变化**：测试里所有 `queries.get(key)` 都要改成 `.text`，否则 `toContain` 对对象恒失败。
3. **外部格式化进程反复 touch**：多次 edit 报「文件已被修改」，重新 read 后重试。