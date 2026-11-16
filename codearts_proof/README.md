# codearts_proof

本目录记录 goodnews 从 Python/FastAPI 重构为 Node.js/TypeScript 全栈版本的全过程证据。

> 记录原则：可追溯、可回放、不含任何真实密钥 / Cookie / 隐私评论文本 / 未打码截图。

## 目录约定

```text
codearts_proof/
  README.md
  YYYY-MM-DD/
    phase-00-audit/
      prompt.md / plan.md / notes.md / manual-check.md
      review/  # 带日期时间的评审记录
    phase-01-skeleton/
    phase-02-api-data/
    phase-03-collectors-jobs/
    phase-04-agent-ui/
    phase-05-release/
  final/
    YYYY-MM-DD_HHMM_final-review.md
```

## 阶段索引

| 阶段    | 名称              | 范围                                                | 状态             |
| ------- | ----------------- | --------------------------------------------------- | ---------------- |
| Phase 0 | 审计与方案        | 旧代码审计、映射表、要素计分、图谱替代、后端规划    | 完成（多轮复核） |
| Phase 1 | 工程骨架          | workspace、TS strict、Fastify、安全插件、Vue 骨架   | 完成             |
| Phase 2 | API 与数据层      | SQLite + migration + FTS5、评价引擎、模型配置、历史 | 完成             |
| Phase 3 | 采集器与任务      | Bilibili 采集、任务、三格式导出、热点               | 完成             |
| Phase 4 | Agent 与生成式 UI | tool loop、SSE、block 渲染、聊天/设置/历史/采集页   | 完成             |
| Phase 5 | 发布与验收        | 生产托管、一键启动、桌面快捷方式、最终记录          | 完成             |

## 最终验收

- typecheck / lint / format / test / build 全部通过（63 个测试）。
- 真实 Bilibili 采集与 md 导出通过。
- Agent SSE 事件链路通过。
- 桌面快捷方式 `C:\Users\liu\Desktop\goodnews.lnk` 可一键启动。
- 详细结论见 `final/2026-11-16_1900_final-review.md`。

## Gate 流程（每阶段）

1. **Gate A 实现**：只做本阶段范围。
2. **Gate B 自检**：typecheck / lint / format / test / build。
3. **Gate C 评审**：独立子代理 Review（Phase 0/1 已执行）。
4. **Gate D 修复**：P0/P1 必修并复测。
5. **Gate E 提交**：一个可回滚 commit。

## 安全约定

- `.env` 只在本机，不提交、不回显。
- 推送用临时 `GIT_ASKPASS`，用后删除。
- 记录中不得出现 token / API Key / Cookie / 评论原文。
