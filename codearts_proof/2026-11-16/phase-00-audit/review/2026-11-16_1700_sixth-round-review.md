# 第六轮复核记录（子代理）

- 时间：2026-11-16 17:00
- 复核方式：仓库内独立子代理，只读
- 结论：**不可进入 Phase 1**，无 P0；第五轮 3 项 P1 中 2 项完全修复、1 项部分；新增 2 项 P1
- 处理：2 项 P1 + 11 项 P2 已修，待第七轮复核

## A–F 验证结论

| 项 | 结论 |
|---|---|
| A 状态一致性 | 通过：notes / plan / codearts_proof README / 项目 README 四处一致 |
| B S10 锚点 | 部分：分值与 50 档一致，但与 S8 的边界判定句未落到 notes |
| C el-* 数量 | 通过：42 处 / 12 种 / 10 个文件，实测复现 |
| D 上轮 P2 抽查 | 通过：22 行 / 10 条 / 五轮、false 移出映射、R7=50、no_claims、7.7 枚举均落实 |
| E 交叉一致性 | 有保留：R3 的局限性值不在枚举内；`confidence` 无定义 |
| F XHS 未验证 | 通过：四处标注齐全，无“无需浏览器”既定陈述 |

## 2 项 P1 与修复

| # | 问题 | 修复 |
|---|------|------|
| 1 | R3 要求“局限性必含未覆盖项”，但 7.7 `limitations` 无对应值，违反“禁止自由文本” | 7.7 `limitations` 增 `uncovered_claims`；R3 明确固定值；`warnings` 增 `insufficient_for_confidence`；新增 `reason` 枚举（含 `no_claims`） |
| 2 | 兼容别名测试要求断言 `confidence`，但新模型未定义 | 7.3 定义 `confidence = overall/100`；`overall=null` 时 `confidence=null`；别名接口返回 0 + `insufficient_for_confidence` |

## 11 项 P2 与处理

| # | 建议 | 处理 |
|---|------|------|
| 1 | S8/S10 边界句只在 review 里 | 写入 notes 7.6：“是否有可核验的核心事实线索” |
| 2 | S7 的 25 与档位语义不符 | 加“封顶优先于档位语义”说明 |
| 3 | `reason=no_claims` 未入枚举 | 7.7 新增 `reason` 行 |
| 4 | stance/propagation 写在 0 列易误读 | 改为“不适用”，并加说明 |
| 5 | “上下完整体”笔误 | 改为“上下文完整” |
| 6 | 迁移说明未区分无来源 | 有来源→insufficient，无来源→unverifiable |
| 7 | 时间戳不可追溯 | 改为“提交时间以 git log 为准” |
| 8 | manual-check 时间未同步 | 已同步 |
| 9 | manual-check 写“两份记录” | 改为“五份” |
| 10 | review 文件名规范只列两种 | 目录约定改为 `<type>.md` 并举例 |
| 11 | Phase 2 路由覆盖表述含糊 | 写明 factcheck/search/social/graph 各自处置 |

## 遗留

- 第七轮复核。
- 待用户确认：小红书 A/B 路线、双入口验收范围。