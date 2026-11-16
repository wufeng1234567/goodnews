# 架构审查记录：Phase 0

- 时间：2026-11-16 15:38
- 审查角色：独立架构评审员（子代理，只读）
- 审查对象：`phase-00-audit/{plan,notes,prompt,manual-check}.md`、`codearts_proof/README.md`、仓库 `README.md`
- 对照代码：`goodnews_python/backend/app`、`frontend/src`
- 结论：**不通过**（1 P0 + 8 P1），已修复并回填

## 审查范围

映射表覆盖度、技术选型与轻量化目标、阶段边界与验收点、产品要求落点（6 维评价 / 双入口 / 生成式 UI / 错误重试 / Prompt 模块化）、安全与仓库卫生。

## P0 发现

### P0-1 小红书方案基于错误事实

- 问题：审计称小红书为“Web API + 登录态，Cookie 可替代浏览器”，实际旧实现是 Playwright 打开页面、拦截页面自身 XHR、滚动触发懒加载。
- 证据：`platforms/xiaohongshu.py:1-8,86,97,132-145,118`。
- 影响：仅注入 Cookie 无法复现页面生成的 `x-s`/`x-t` 签名与滚动加载，Phase 3 必失败。
- 修复：notes 9.2 改为双路线（A 纯算签名优先 / B 可选 Playwright 兜底），并写入能力矩阵与“按能力可用”验收。

## P1 发现

| # | 问题 | 证据 | 修复 |
|---|------|------|------|
| 1 | 映射表漏 `llm/client.py`、`core/url_guard.py`、`core/config.py` | `llm/client.py`、`url_guard.py:28-55`、`config.py:40-119` | notes 第 6 节补 3 行 |
| 2 | 护栏仅“名义保留”，未随评价模型重写 | `guardrails.py:28-100` | notes 第 8 节逐条 R0–R5 + R7–R11 |
| 3 | 6 维评价/6 值无定义、无阶段归属；导出依赖评价但无 Phase 产出 | 文档缺口 | notes 第 7 节完整定义；评价引擎归 Phase 2 |
| 4 | Phase 1–5 无 DoD | `codearts_proof/README.md` | 补每阶段 DoD |
| 5 | 双入口复用无落点 | 文档缺口 | notes 第 11 节分层契约 + 一致性用例 |
| 6 | Agent 错误分类与重试缺失 | 文档缺口 | notes 第 12 节码表与策略 |
| 7 | Google News 解码能力静默降级 | `search_service.py:20,171` | notes 9.3 明确替代与失败提示 |
| 8 | FTS5 中文检索可行性未评估 | 文档缺口 | notes 9.4 trigram + 短查询兜底 + 5 条测试 |

## P2 发现（已采纳部分）

- 规模数字失真 → 已改为双值口径（7,316 / 6,356）。
- 覆盖率公式边界（0 主张）→ 已在 5.1 写明 `1 if n<=1`。
- 抖音一级评论无需真实签名 → 已在 5.3 拆为三档。
- `.gitignore` 缺 `*-journal` / `*.bak` → 已补。
- `.env.example` 缺失 → Phase 1 创建。
- 文档状态与提交不一致 → plan 已回填。
- 大评论量写入争用 → 风险表补“分批事务 + 进度节流”。

## 修复结论

全部 P0/P1 已在 notes/plan/README 中闭环，未留 P2 阻断项。待第二轮独立复核。