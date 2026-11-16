# 第七轮复核记录（子代理）

- 时间：2026-11-16 17:10
- 复核方式：仓库内独立子代理，只读；本轮采用明确的 P0/P1/P2 判定标准
- 结论：**不可进入 Phase 1**，无 P0；1 项 P1（`confidence` 断言与 null 分支冲突）
- 处理：1 项 P1 + 7 项 P2 已修，待第八轮复核

## 验证结论

| # | 检查项 | 结论 |
|---|--------|------|
| 1 | confidence 定义与别名测试 | 部分：定义齐全，但断言要求“一致”与 null→0 冲突 |
| 2 | 7.7 枚举闭合 | 通过 |
| 3 | 标签/枚举是否都有定义 | 基本闭合，仅 intensity 类型未定义 |
| 4 | 状态一致与 plan 自洽 | 通过（manual-check 份数滞后） |
| 5 | 前五轮修复无回退 | 通过（S2/S7/S10/el-*/R 编号/FTS5 均复现） |
| 6 | XHS 未验证表述 | 通过 |

## 1 项 P1 与修复

| 问题 | 修复 |
|------|------|
| notes 规定别名在 `confidence=null` 时返回 0，但测试断言要求两接口 `confidence` 一致；S2/S5 必然落入 null 分支，测试无法执行 | 断言改为条件化：新侧非 null 时相等；为 null 时别名返回 0 且 `warnings` 必含 `insufficient_for_confidence` |

## 7 项 P2 与处理

| # | 建议 | 处理 |
|---|------|------|
| 1 | manual-check 写“五份记录”，实际 6 份 | 改为六份 |
| 2 | notes 第 15 节两条列表挤在一行 | 已换行 |
| 3 | `intensity` 未定义类型 | 定义 0–100 整数 |
| 4 | R2 括注易误读为 0.75→75 | 写明“封顶值即 25，不按比例换算” |
| 5 | manual-check 路线 A 仍以“无浏览器”开头 | 改为“假定无需浏览器，未验证” |
| 6 | null 分支无测试覆盖 | 断言中补 `insufficient_for_confidence` |
| 7 | `/capabilities.reason` 取值域未定义 | 定义 `ok` / `not_installed` / `not_logged_in` / `platform_unavailable` |

## 遗留

- 第八轮复核。
- 待用户确认：小红书 A/B 路线、双入口验收范围。