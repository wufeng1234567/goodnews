# Phase 2 计划：API 与数据层

时间：2026-11-16
状态：完成，自检通过

## 目标

1. SQLite 连接、PRAGMA、migration、FTS5 探针。
2. 契约扩展：评价、历史、模型配置。
3. 评价引擎：要素计分 + R1–R11 + S1–S11。
4. 模型配置（加密、掩码、连接测试）。
5. 历史查询与 `/factcheck` 兼容别名。

## 任务清单

| #   | 任务                                                      | 状态 |
| --- | --------------------------------------------------------- | ---- |
| 1   | better-sqlite3 安装与构建验证                             | 完成 |
| 2   | migration（业务表 + 图谱表 + FTS5）                       | 完成 |
| 3   | FTS5 探针（版本 + trigram）                               | 完成 |
| 4   | 评价契约（输入/结果/历史）                                | 完成 |
| 5   | 要素计分（4 维 × 4 要素）                                 | 完成 |
| 6   | 护栏 R1–R11                                               | 完成 |
| 7   | 评价仓库与历史查询                                        | 完成 |
| 8   | AES-GCM 凭据加密与掩码                                    | 完成 |
| 9   | 模型配置服务与 `/models`                                  | 完成 |
| 10  | `/evaluations`、`/factcheck`、`/history`、`/capabilities` | 完成 |
| 11  | 测试（S1–S11、护栏、DB、API）                             | 完成 |
| 12  | 自检与端到端验证                                          | 完成 |

## 验收

- [x] `pnpm typecheck` 通过
- [x] `pnpm lint` 0 error
- [x] `pnpm test` 50 个用例通过
- [x] `pnpm build` 通过
- [x] 启动后 `/health` 显示 db/fts ok
- [x] 创建评价 → overall 64、历史可查、模型配置默认值正确
- [ ] 子代理 Review（Phase 2 结束后统一进行）
