# Phase 11 验证记录

时间：2026-11-17

## 静态检查

```text
pnpm --filter @goodnews/contracts build -> 成功
pnpm --filter @goodnews/server typecheck -> 通过
pnpm --filter @goodnews/web typecheck    -> 通过
pnpm --filter @goodnews/web build        -> 成功，diagnose-BSjHod_q.js 9.79 kB
```

## 后端实测：中文问题

输入：`特朗普有说过不支持乌克兰嘛关于俄乌战争`

```text
耗时 13.2s
understanding: 你在问「言论核查」：特朗普、乌克兰、俄乌战争。未指定时间，已按多个时期分别检索。
headline: 找到 8 条观点，但未见一手来源，建议继续核实
tags: ["speech_attribution"]
domains:
  gov_cn ok 6 / bing_zh ok 6 / reuters ok 6 / ap ok 6
  bbc empty 0 / youtube empty 0 / fact_check ok 6
points: 8（页面显示前 5 条，其余折叠）
notFound: 未找到相关视频原话（已检索 YouTube）
```

## 后端实测：英文问题

输入：`Did Trump say he does not support Ukraine?`

```text
耗时 16.5s
questionType: statement
language: en
region: international
englishQuery: Trump Ukraine statement video transcript
headline: 找到 8 条观点，但未见一手来源，建议继续核实
tags: ["speech_attribution"]
points: 8
domains: 7 个（bbc / youtube 为空，其余 ok）
```

## 前端实测（Playwright + 系统 Chrome）

```text
中文：
  headline 已渲染
  understanding 已渲染
  domains = 7
  points = 5（折叠 3 条）
  notFound = 1
  copyButtons = 8
  columns = 0（无矛盾观点）

英文：
  headline 已渲染
  understanding 已渲染
  domains = 7
  points = 5
  notFound = 1
  copyButtons = 8
```

## 已知限制

- BBC / YouTube 当前多次返回空结果，已如实显示“该域未返回结果”并写入未覆盖域；未伪造结果。
- 矛盾分栏只在 supports/refutes 同时出现时展示；本次测试结果均为 context，因此未出现分栏。
- 图片反搜仍未接入，检测器标 skipped。