# codearts_proof

本目录记录 goodnews 从 Python/FastAPI 重构为 Node.js/TypeScript 全栈版本的全过程证据。

> 记录原则：可追溯、可回放、不含任何真实密钥 / Cookie / 隐私评论文本 / 未打码截图。

## 目录约定

```text
codearts_proof/
  README.md
  YYYY-MM-DD/
    phase-00-audit/
      prompt.md
      plan.md
      notes.md
      review/
        YYYY-MM-DD_HHMM_<type>.md
        # type 示例：architecture-review / bug-check /
        # third-round-review / fourth-round-review / ...
      manual-check.md
    phase-01-skeleton/
    phase-02-api-data/
    phase-03-collectors-jobs/
    phase-04-agent-ui/
    phase-05-release/
  final/
    YYYY-MM-DD_HHMM_final-review.md
```

## 阶段索引

| 阶段    | 名称                       | 范围                                                 | 状态             |
| ------- | -------------------------- | ---------------------------------------------------- | ---------------- |
| Phase 0 | 审计与方案                 | 旧代码审计、映射表、要素计分、图谱替代、后端规划     | 方案定稿，待复核 |
| Phase 1 | 工程骨架                   | workspace、TS strict、lint/test/build 基线           | 未开始           |
| Phase 2 | API 与数据层（含评价引擎） | SQLite + migration + FTS5、契约、评价 pipeline、路由 | 未开始           |
| Phase 3 | 采集器与后台任务           | 三平台采集、任务、导出                               | 未开始           |
| Phase 4 | Agent 与生成式 UI          | Prompt 模块、tool loop、事件协议、前端               | 未开始           |
| Phase 5 | 发布与验收                 | 生产托管、Gitee 推送、最终审查                       | 未开始           |

> 评价引擎归属 Phase 2：导出（Phase 3）依赖评价结果，顺序不可颠倒。

## 每阶段 DoD（完成定义）

### Phase 1

- `pnpm install` 成功，workspace 三包可解析。
- `pnpm typecheck` / `lint` / `test` / `build` 全绿（空实现也必须有真实脚本）。
- ESLint `max-lines: 700` 为 error。
- `.env.example` 只含变量名，不含值。
- SQLite 依赖探针：安装 better-sqlite3 后记录 `sqlite_version()`，并验证 `tokenize='trigram'` 建表可用（不建业务表）。

### Phase 2

- migration 可正反向执行；启动时强制断言 FTS5 版本与 trigram，不满足 `FTS_UNAVAILABLE` fail fast。
- 契约 zod schema 与前端类型同源。
- 旧 19 条路由处置明确：`factcheck`→`evaluations`（保留兼容别名）、`search`/`social` 保留、`graph`→`capabilities` 标注不可用；新增 `history`/`models`/`capabilities`。
- 评价引擎按**要素清单计分**（每维 4 要素 × 25 分），通过 S1–S11 与 R1–R11 测试。
- 图谱走 SQLite 4 表 + graphology；`predicate_meta` 区分单值/多值；空图与不可用分开；导入断言 41 实体 / 30 关系。
- `/api/v1/factcheck` 兼容别名可用，`contract.factcheck_alias_mapping` 通过。

### Phase 3

- 能力矩阵真实反映可用性，未启用能力返回 `CAPABILITY_UNAVAILABLE`。
- 采集数据来自 XHR/JSON，无正文 DOM 兜底。
- 任务支持进度、取消、重试、断点。
- 三格式导出含来源链接与采集时间。
- 性能指标（可度量，测试环境固定为：本机 Windows、同城网络、B 站单个 5 万评论视频、SQLite 本地盘）：
  - 5 万条评论：单次采集 ≤ 60s 完成，写入按 500 条/事务分批；
  - 25 万条评论导出：**worker_threads + 独立只读连接**，导出期间 `/health` 每 2s 有响应，p99 < 200ms；
  - 事件循环阻塞：`monitorEventLoopDelay` p99 < 100ms；
  - 导出中断后可从断点续传，不重复写入；
  - 导出路径**不调用** graph_check，只读已落库结果。
  - 环境不同时记录实测值，达标结论按同机基线比较，不跨机器比较。

### Phase 4

- 8 类事件协议可流式推送。
- 未知 UI block 降级为文本。
- 双入口同结果一致性用例通过。
- 错误分类与重试符合 notes 第 12 节。
- 无 shell / 文件写入 / 任意网络工具暴露。

### Phase 5

- 生产模式后端托管前端构建产物。
- `git ls-remote` 与本地 HEAD 一致。
- 无密钥进入仓库与日志。
- 最终审查无 P0/P1。

## Gate 流程

1. **Gate A 实现**：只做本阶段范围。
2. **Gate B 自检**：typecheck / lint / test / build，输出留档。
3. **Gate C 评审**：独立子代理 Review。
4. **Gate D 修复**：P0/P1 必修并复测。
5. **Gate E 提交**：一个可回滚 commit，暂停等用户确认。

## 安全约定

- `.env` 只在本机，不提交、不回显。
- 推送用临时 `GIT_ASKPASS`，用后删除。
- 记录中不得出现 token / API Key / Cookie / 评论原文。
