# codearts_proof

本目录记录 goodnews 从 Python/FastAPI 重构为 Node.js/TypeScript 全栈版本的全过程证据：
阶段计划、关键 Prompt、实现说明、自检输出、子代理 Review、Bug 检测、手动验证步骤。

> 记录原则：可追溯、可回放、不含任何真实密钥 / Cookie / 隐私评论文本 / 未打码截图。

## 目录约定

```text
codearts_proof/
  README.md                       # 本文件：目录说明与阶段索引
  YYYY-MM-DD/
    phase-00-audit/               # 阶段目录：编号 + 阶段名
      prompt.md                   # 本阶段使用/修改的关键 prompt
      plan.md                     # 目标、任务清单、完成状态
      notes.md                    # 实现说明、决策、踩坑、未完成项
      review/                     # 子代理审查记录（文件名带日期时间）
      manual-check.md             # 给用户的手动验证步骤
    phase-01-skeleton/
    phase-02-api-data/
    phase-03-collectors-jobs/
    phase-04-agent-ui/
    phase-05-release/
  final/
    YYYY-MM-DD_HHMM_final-review.md
```

## 阶段索引

| 阶段 | 名称 | 状态 | 关键产物 |
|------|------|------|----------|
| Phase 0 | 审计与重构方案 | 进行中 | 旧代码审计、功能映射表、阶段计划 |
| Phase 1 | 工程骨架 | 未开始 | pnpm workspace、TS strict、lint/test/build 基线 |
| Phase 2 | API 与数据层 | 未开始 | SQLite + migration + FTS5、Fastify 路由、zod 契约 |
| Phase 3 | 采集器与后台任务 | 未开始 | B站/抖音/小红书采集器、任务队列、三格式导出 |
| Phase 4 | Agent 与生成式 UI | 未开始 | Prompt 模块、tool loop、事件协议、聊天式前端 |
| Phase 5 | 发布与验收 | 未开始 | 生产托管、Gitee 推送、最终审查 |

## Gate 流程（每阶段必须全部通过）

1. **Gate A 实现**：只做本阶段范围。
2. **Gate B 自检**：`typecheck` / `lint` / `test` / `build`，输出落到本阶段目录。
3. **Gate C 评审**：独立子代理 Review，结论落到 `review/`。
4. **Gate D 修复**：P0/P1 必须修复并复测，P2 记录待办。
5. **Gate E 提交**：一个可回滚 commit，然后暂停等待用户确认。

## 安全约定

- `.env` 只存在于本机，不提交、不回显。
- 推送使用临时 `GIT_ASKPASS` 文件，用后立即删除。
- 任何记录、日志、提交信息中不得出现 token / API Key / Cookie。