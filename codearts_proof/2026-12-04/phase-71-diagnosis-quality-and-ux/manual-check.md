# 验证与人工检查记录（Phase 71）

## 1. 类型、静态检查、单测与构建验证

执行目录：`d:\goodnews\goodnews_ts`（最终代码定稿后全量实测输出）

1. **TypeScript 类型检查**（`pnpm typecheck`）：
   - `packages/contracts typecheck: Done`
   - `apps/web typecheck: Done`
   - `apps/server typecheck: Done`
   - 退出码：`0`
2. **ESLint 检查**（针对本次 Phase 71 改动的 26 个前后端源码、契约与单测文件执行 `npx eslint`）：
   - 退出码：`0`（0 errors / 0 warnings）
3. **自动化单元测试**（`pnpm test`）：
   - `Test Files  42 passed (42)`
   - `Tests  300 passed (300)`
   - 包含 `apps/server/tests/diagnosis-quality.test.ts` (6 tests)、`apps/server/tests/diagnosis-pipeline.test.ts` (30 tests)、`apps/server/tests/search-filter.test.ts` (5 tests)、`apps/server/tests/prompts.test.ts` (8 tests)、`apps/web/tests/diagnosisConclusion.test.ts` (6 tests)
4. **全量构建**（`pnpm build`）：
   - `packages/contracts build: Done`
   - `apps/server build: Done`
   - `apps/web build: ✓ 147 modules transformed. ✓ built in 3.42s`

## 2. 实时端到端验证（`POST http://127.0.0.1:18610/api/v1/diagnoses/stream`）

输入样本取自本机 `/api/v1/global-hot?category=ai&q=MiniMax-M4&limit=1` 真实条目，按新格式拼接：
- `MiniMax-M4, an open-weight, natively multimodal Mixture-of-Experts model`
- `摘要：MiniMax 发布开放权重、原生多模态的混合专家模型 M4。`
- `发布日期：2026-12-03`
- `原文链接：https://github.com/MiniMax-AI/MiniMax-M4`

### 修复前 vs 修复后实测对比

| 检查维度 | 修复前（用户反馈） | 修复后首轮 E2E（task-979，修前 Search） | 最终修复后 E2E（task-1058，定稿实测） |
| --- | --- | --- | --- |
| 核查主体与时间 | 混入 `cmrdporcupine`、`Hacker News AI`；输出「你没有指定时间…」 | `核查对象：MiniMax、MiniMax-M4、M4 · 时间：2026-12-03` | `核查对象：MiniMax-M4、MiniMax、M4、Mixture-of-Experts · 时间：2026-12-03` |
| 领域检索表现 | 3 类（Reuters/AP/BBC）未覆盖，只留自媒体 | 4 类域全返回 `empty(0)` | `bing_zh:ok(6) \| tech_official:ok(1) \| en_web:ok(5) \| reuters:empty(0)` |
| 材料与官方占比 | 6 条一般媒体，无官方原文 | 仅 1 条 GitHub 标题页 | `找到 8 条相关材料，其中 5 条来自官方或原始文件`（含 GitHub 技术报告、MiniMax 官方、ifanr 等，零重复斜杠 URL） |
| 综述与核心事实 | 无归纳结论，多条复述「XX 称发布 M4」 | 仅提示「标题未给出规格」 | `analysisSummary`：「官方技术报告称，MiniMax-M4 是开放权重、原生多模态 MoE 模型，总参数 2.74T、每 token 激活 66B；有媒体称其参数达 3 万亿并计划数周后开源。」；`keyFacts` 含 3 条实据要点 |
| 下一步核对建议 | 「中国政府网站内搜索」「Reuters 搜索」 | `GitHub 查仓库`、`HuggingFace 查模型`、`arXiv 查论文`、`Bing 英文查官方` | 同左（全科技渠道，无 `gov.cn`） |
| SSE 流式进度与复核 | 阻塞等待，无阶段反馈 | HTTP 200 SSE，`46.4s` 完成 | HTTP 200 SSE（`正在同时搜索 4 类科技来源` → `正在读取原文（6/6）` → `3/3` 专家复核 `degraded=false` → `72.1s` 完成） |
