# Phase 0 关键 Prompt 记录

时间：2026-11-16 15:34
角色：架构师 / 产品工程师 / Agent 工程师 / 重构执行代理

## 1. 本阶段输入（用户需求摘要）

> 将 goodnews 从 Python/FastAPI 重构为轻量化、低依赖、以 Agent 为入口的全栈
> Node.js/TypeScript 版本。两套入口（手动 UI + Agent 工具）复用同一业务服务。
> 按 Phase 0 → Phase 5 分阶段执行，每阶段独立自检、Review、修复、记录、提交并暂停。

关键约束（全文见会话，此处仅保留决策依据）：

- 旧版 `goodnews_python` 只读，不修改、不复制运行时依赖。
- 新项目 `goodnews_ts`，Node 22.19+、TS strict、pnpm workspace。
- 前端保留 Vue 3 + Vite + TS，不为“全栈 Node”同时重写技术栈。
- 后端单进程 Fastify，SQLite（better-sqlite3）+ migration + FTS5。
- 不引入 PostgreSQL / Redis / Neo4j / Docker 作为运行时必需依赖。
- Agent 为自研轻量 tool loop，不引入 @piagent/platform / Vercel AI SDK。
- 评价不做真假二元判断，固定 6 维评价，事实状态 6 值。
- 导出 xlsx / md / txt，内容含来源链接与采集时间。
- 模型配置支持切换与能力探测（文本 / 工具 / 视觉），Key 只存服务端。

## 2. 本阶段使用的分析 Prompt（实际执行）

```text
扫描 D:\goodnews\goodnews_python 的真实实现，不要按描述假设结构：
1) 列出目录与模块、每个模块职责与行数；
2) 提取 FastAPI 路由清单与请求/响应契约；
3) 提取 LangGraph 节点顺序、状态字段、guardrail 规则；
4) 提取三平台采集的真实数据来源（API/XHR vs DOM）；
5) 提取导出字段、历史快照字段、配置项清单；
6) 输出“旧功能—新实现—保留/降级/删除”映射表与风险清单。
禁止读取 .env 内容，禁止修改旧项目。
```

## 3. 后续阶段 Prompt 模块规划（版本化）

| 文件                                | 版本 | 职责                     | 不做什么              |
| ----------------------------------- | ---- | ------------------------ | --------------------- |
| `prompts/system.md`                 | v1   | 角色、边界、总规则       | 不放评价标准          |
| `prompts/router.md`                 | v1   | 意图识别与工具路由       | 不放工具参数细节      |
| `prompts/tools/collect_comments.md` | v1   | 评论采集参数与约束       | 不放评价标准          |
| `prompts/tools/fetch_hot.md`        | v1   | 热点参数与来源说明       | 不编造来源            |
| `prompts/tools/evaluate_content.md` | v1   | 评价工具调用约定         | 标准引用 rubric       |
| `prompts/tools/export_report.md`    | v1   | 导出格式与前置条件       | 不直接拼文件内容      |
| `prompts/tools/history_query.md`    | v1   | 历史筛选与回放           | 不改写历史            |
| `prompts/tools/model_config.md`     | v1   | 模型查看/修改            | 不回显完整 Key        |
| `prompts/evaluation/rubric.md`      | v1   | 6 维评价标准（唯一来源） | 不被复制到其他 Prompt |
| `prompts/report.md`                 | v1   | 报告结构规范             | 不判断真假            |
| `prompts/safety.md`                 | v1   | 安全、拒答、隐私         | 不覆盖业务规则        |

运行期按需加载：system + safety 常驻，router 用于首轮意图，工具说明仅在
规划到该工具时注入，rubric 仅在评价链中注入。

## 4. Prompt 快照测试要求

- 每个 Prompt 文件头部带 `version:` 元数据。
- `tests/prompts/snapshot.test.ts` 对渲染后的最终 Prompt 文本做快照。
- 修改 Prompt 必须同时更新快照并在 `notes.md` 说明行为变化。
