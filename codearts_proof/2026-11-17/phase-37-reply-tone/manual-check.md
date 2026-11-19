# 验证记录（2026-11-17，phase-37）

## 1. 代码层确认

```
$ rg -n "通不过|不通过|未通过|未达标|审核|驳回" apps packages
（无输出）
```

结论：该措辞由模型生成，不是代码硬编码。

## 2. 真实对话验证（临时测试，跑完已删除）

输入：`帮我查查“四天工作制试点”的原始出处和官方通报。`

输出摘要（真实模型，约 55s）：

```
我按“追踪原始出处”的流程查了一遍，结论是：**目前没有定位到一手来源或官方通报**，
现有材料看起来都是转述性的。

**这一轮查到的**
- 信息分析流程共梳理出 8 条相关观点表述，但其中没有一条能追到原始文件、发布机构或当事人页面…
- 关键词热点检索这次没跑通，返回的是网络超时错误（NETWORK_TIMEOUT）…

**需要留意的点**
“四天工作制试点”不是一个单一事件，至少可能指向几类完全不同的东西…

**你补充这些，我可以继续往下追**
1. 你看到这条说法的地方（链接、截图或原文段落）…
2. 涉及的国家/城市/企业名称；
3. 有没有提到具体时间、文号或发布部门…
4. 若手上有配图，直接把图片发我…

另外说明一下：这类话题的官方通报通常发布在主管部门官网或政务新媒体上，
最终是否确有其事，建议以对应部门的正式发布为准；
我能做的是帮你把流传链条和缺口摆清楚，不代替官方口径下判断。
```

断言：

- 不含「通不过」「不通过」「未通过」；
- 结构为「结论 → 查到什么 → 需要留意 → 用户可补充 → 免责说明」。

## 3. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  22 passed (22)
      Tests  157 passed (157)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.56s
apps/web build: Done
exit=0
```

## 4. 变更清单

```
M  apps/server/src/services/llm/prompts/agent.ts
M  apps/server/tests/__snapshots__/prompts.test.ts.snap
?? codearts_proof/2026-11-17/phase-37-reply-tone/
```

未提交 commit。