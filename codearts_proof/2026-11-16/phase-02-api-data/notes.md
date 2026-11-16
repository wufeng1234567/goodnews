# Phase 2 笔记：数据层与评价引擎

时间：2026-11-16

## 1. 实现结构

```text
apps/server/src/
  infra/db/
    connection.ts        # PRAGMA: WAL / NORMAL / busy_timeout=300 / FK / cache
    migrations.ts        # 001_init：业务表 + 图谱表 + FTS5
    migrate.ts           # schema_migrations，事务内按版本执行
    probe.ts             # sqlite_version + trigram 探针
    repositories/
      evaluation-repository.ts
      settings-repository.ts
  services/
    evaluation/
      elements.ts        # 4 维 × 4 要素，null 条件与时间档位
      guardrails.ts      # R2/R3/R4/R9/R11 + 去重
      engine.ts          # 聚合、总分、摘要
    credentials/crypto.ts # AES-256-GCM + 本地密钥文件
    model-config/service.ts
  api/routes/
    evaluations.ts / factcheck.ts / history.ts / models.ts / capabilities.ts
```

## 2. 关键设计

| 决策                                             | 理由                                                                  |
| ------------------------------------------------ | --------------------------------------------------------------------- |
| 评价输入为结构化契约（来源元数据 + 可选 claims） | Phase 2 不依赖 LLM 即可测试 S1–S11；Phase 4 由 Agent/LLM 填充同样结构 |
| 要素计分为纯函数                                 | 可单测、可解释，报告能列出满足/未满足要素                             |
| `null` 优先于 0                                  | 无材料不等于质量差；`evidence=null` 时总分强制 null                   |
| 封顶统一 `min(要素分, 封顶值)`                   | 不把 0 分或 null 抬升                                                 |
| 总分按可用权重归一化                             | 缺失维度不拉低分数，可用权重 <0.6 不出总分                            |
| 模型 Key 用 AES-GCM 加密 + 掩码返回              | 满足“前端不暴露完整 Key”                                              |
| 测试注入 `db: :memory:` + 临时目录               | 不污染真实 data/                                                      |
| migration 用 TS 字符串而非外部 SQL 文件          | 避免构建后 SQL 文件路径问题                                           |

## 3. 自检输出

```text
$ pnpm typecheck        contracts / server / web 通过（含 tests）
$ pnpm lint             0 error 0 warning
$ pnpm format:check     通过
$ pnpm test             8 文件 / 50 用例通过
$ pnpm build            通过

运行时：
GET  /api/v1/health   {"checks":{"db":"ok","fts":"ok","llm":"not_configured","graph":"disabled"}}
POST /api/v1/evaluations -> 201，overall=64（source 75 / evidence 75）
GET  /api/v1/history  -> total=1
GET  /api/v1/models   -> 默认 openai-compatible / deepseek-flash / hasApiKey=false
```

## 4. 已知边界

- 图谱表已建，但校验实现留到 Phase 4（`graphEnabled=false`，报告写“未校验”）。
- 抖音/小红书采集尚未实现，`/capabilities` 标 `not_configured` / `not_installed`。
- 模型连接测试只探测 `/models` 与一次最小 chat；工具/视觉能力不谎报。
- `/factcheck` 为有损兼容（insufficient/unverifiable/opinion 都映射为 insufficient_evidence）。
