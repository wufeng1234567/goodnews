# 验证记录（2026-11-19，phase-58）

## 1. 类型检查

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

## 2. 单元测试

```
$ pnpm exec vitest run
Test Files  35 passed (35)
     Tests  233 passed (233)
```

本轮同步的断言（旧 → 新）：

```
找到 6 条观点…            → 找到 N 条相关材料…
本次未检索到新观点，复用上一轮 12 条证据 → 这次没有搜到新的材料，沿用上次查到的 12 条
审查员补充 2 条来源        → 补充搜索到 2 条
已检索 4 域，成功 4 域     → 已搜索 4 类来源，4 类找到结果
正在解析消息并生成检索式   → 正在拆解问题并准备搜索
正在生成观点卡片           → 正在整理要点
专家审查中（0/3）          → 正在复核（0/3）
```

## 3. Lint

```
$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

两条为改动前已存在的 warning（`CollapsibleCard.vue`、`MarkdownBody.vue`）。

## 4. 构建

```
$ pnpm build
apps/web build: ✓ built in 2.83s
apps/web build: Done
```

## 5. 真实会话（新文案）

```
FIRST  sid=fa6ffd0f-…
  headline: 找到 3 条相关材料，但没有官方原文，建议继续核对
  evidence 12 / previous 0 / retrieval ok

SECOND sid=fa6ffd0f-…
  headline: 这次没有搜到新的材料，沿用上次查到的 12 条，建议核对原文是否还有效
  evidence 12 / previous 12 / retrieval skipped
```

模型正文里也出现「检索环节这次直接沿用了上一次的结果」，与卡片口径一致。

## 6. 前端截图

`screenshots/diagnosis-copy.png`

headless Chrome 打开 5173、点击最新会话、滚动到卡片后截取（826×179）。CDP 读取到的 DOM 文本：

```
要点 0 条 · 来源 12 条 · 沿用上次 12 条
```

## 7. 残留检查

```
$ rg "观点卡片|专家审查|条意见|阻断问题|检索轨迹|检测器状态|未检索|一手来源"
```

用户可见位置已无匹配；剩余命中均为代码注释或内容评价语境中的「观点/预测」。

## 8. 未处理

- 模型推理仍可能是英文（用户明确表示不用管，属模型侧限制）；
- 旧会话的卡片 headline 存在 `card_json` 里，不会回溯改写，只对新分析生效。
## 9. 正式回复规则（prompt）

在 `agent.ts` 的 Tone and wording 增加两条：

- 开门见山给答案；不允许先写一个「结论」标题，然后只说没查到；
- 回复最多四段，禁止复述卡片内容或工具摘要。

提示词快照已更新：

```
$ pnpm exec vitest run apps/server/tests/prompts.test.ts -u
Snapshots  4 updated
Tests  8 passed (8)
```

全量复跑：

```
$ pnpm exec vitest run
Test Files  35 passed (35)
     Tests  233 passed (233)
```