# Phase 0 手动验证清单

时间：2026-11-16（提交时间以 git log 为准）
适用对象：用户在本机 `D:\goodnews` 下探查确认。

## 1. 确认旧项目未被修改

```bat
cd /d D:\goodnews\goodnews_python
git status --short
```

预期：无输出（本次只读）。

## 2. 复核统计口径

```bat
cd /d D:\goodnews\goodnews_python
find backend/app -name "*.py" | xargs wc -l | tail -1
find backend/app -name "*.py" | xargs grep -c "[^[:space:]]" | awk -F: "{s+=$2} END{print s}"
wc -l frontend/src/views/SocialView.vue
grep -c "[^[:space:]]" frontend/src/views/SocialView.vue
```

预期与 notes 第 2 节一致：

| 项             | 总行  | 非空行 |
| -------------- | ----- | ------ |
| backend/app    | 7,316 | 6,356  |
| SocialView.vue | 908   | 810    |

## 3. 查看 Phase 0 记录

按顺序打开：

1. `codearts_proof\2026-11-16\phase-00-audit\plan.md`
2. `codearts_proof\2026-11-16\phase-00-audit\notes.md`
3. `codearts_proof\2026-11-16\phase-00-audit\review\` 下全部 Review 记录（按时间顺序）

重点确认以下四处是否符合预期：

### 3.1 小红书方案（notes 9.2）

- 路线 A：纯算签名（假定无需浏览器，**未验证，Phase 3 spike gate**；连续 3 次成功前不承诺）
- 路线 B：可选 Playwright，默认不装（兜底）
- 未启用时返回 `CAPABILITY_UNAVAILABLE`，不伪造成功
- 双入口一致性验收改为“按能力可用”

**需要你确认**：是否接受 A 优先、B 兜底？

### 3.2 评价模型（notes 第 7 节）

- 6 维、0–100 刻度、权重 0.30/0.35/0.15/0.20
- 第 5 维只做描述标签，第 6 维仅社媒，均不计入总分
- 总分在可用权重 < 0.60 时不展示
- 6 值事实状态与旧 4 值映射（有损兼容）
- 11 条样例 S1–S11

**需要你确认**：权重与“总分仅辅助”的呈现方式是否接受？

### 3.3 护栏迁移（notes 第 8 节）

- 旧 R1–R6 逐条有新落点与测试用例
- 新增 R7–R11（多源独立、传播维度限社媒、未解析链接降分、情绪只描述、分数可追溯）

### 3.4 平台能力矩阵（notes 9.1）

- Bilibili：公开 API，深翻页需 Cookie
- 抖音：一级评论匿名，详情需签名+登录
- 小红书：必须登录，可能需要可选浏览器

## 4. 确认提交可回滚

```bat
cd /d D:\goodnews\goodnews_ts
git log --oneline
git show --stat HEAD
```

预期：首提交 `e2b12ad` + 本轮修订提交，仅含 `codearts_proof/`、`.gitignore`、`README.md`。

## 5. .env 状态（Phase 5 前需补齐）

```bat
if exist D:\goodnews\goodnews_ts\.env (echo EXISTS) else (echo MISSING)
```

当前预期 `MISSING`。Phase 5 推送前填入 `GITEE_TOKEN`、`DEEPSEEK_API_KEY`，不要发到对话里。

## 6. 确认后的下一步

回复“Phase 0 通过”或提出修改点。通过后进入 Phase 1：

- pnpm workspace + TS strict 基线
- ESLint（max-lines 700 error）/ Prettier / vitest
- `packages/contracts`、`apps/server`、`apps/web` 骨架
- typecheck / lint / test / build 空链路跑通

## 已知问题

- 无。Phase 0 不产生可运行代码。
- 待你确认：小红书路线、双入口验收范围。
