# Phase 9 验证记录

时间：2026-11-16

## 本次范围

本次只做方向决策与记录，未修改代码、未运行测试。

## 已完成

- 明确判断：转向“信息可信度诊断系统”比继续死磕评论采集更合理。
- 给出中文名候选，推荐「察真」。
- 完成现有代码资产映射：复用 / 改造 / 新增 / 降级。
- 写入本目录 4 个证明材料文件。

## 未验证 / 待确认

- 中文名最终选择。
- 图片反搜与网页检索的 API 方案及 key 来源。
- 诊断卡字段与前端交互细节。
- 现有六维评价引擎改造范围。

## 说明

未运行 `pnpm test`，因为本次没有代码改动；后续进入实现阶段时再按改动范围运行对应单测、typecheck、lint、build。
## 8. 后端 MVP 验证（23:40）

```text
pnpm --filter @goodnews/contracts build   -> 成功
pnpm --filter @goodnews/server typecheck  -> 通过
pnpm exec vitest run apps/server/tests/diagnosis.test.ts -> 5 passed
```

接口实测（POST /api/v1/diagnoses）：

1. 虚构消息「国家发展改革委 2026 年投入 5000 亿元」
   - 3.2–4.1 秒返回
   - `tags = ["unverified"]`
   - `evidence = 0`
   - 返回 3 条人工检索入口
2. 真实政策消息「中国人民银行下调存款准备金率 0.5 个百分点」
   - 3.5 秒返回
   - `tags = ["unverified"]`
   - `evidence = 0`
   - `searchLinks` 关键词为「中国人民银行 存款准备金率 0.5个百分点」

结论：解析、诊断卡、落盘、反馈接口已跑通；自动检索源在当前无 key 环境下不稳定，已按设计降级为可点击的人工检索入口，未伪造证据。

未验证：前端诊断页尚未实现；检索 API key 方案未确定。

## 9. 前端验证（00:05）

```text
pnpm --filter @goodnews/web typecheck -> 通过
pnpm lint                              -> 0 error（仅 MarkdownBody.vue 既有 v-html warning）
pnpm --filter @goodnews/web build      -> 成功，产出 diagnose-Ck8vD86k.js 6.52 kB
netstat                                -> 3100、5173 均在监听
curl http://127.0.0.1:5173/diagnose    -> HTTP 200
```

未验证：真实浏览器内的提交、证据折叠、反馈按钮点击效果，需要用户在 5173 页面确认。

## 10. DeepSeek 搜索与复制按钮验证（00:45）

官方 Search 接口直连验证（读取 .env，未打印 Key）：

```text
base https://api.deepseek.com keyPrefix sk- keyLen 35
status 200 len 6272
```

诊断接口实测（文本：特朗普有说过不支持乌克兰嘛关于俄乌战争）：

```text
status 200
耗时 4.1s
provider=deepseek-search
evidence 5 条
示例来源：国际在线、新浪财经、中国网、网易
```

前端：

```text
pnpm --filter @goodnews/web typecheck -> 通过
pnpm lint                              -> 0 error（仅既有 v-html warning）
pnpm --filter @goodnews/web build      -> 成功，diagnose-CYLLh40B.js 7.44 kB
```

未验证：复制按钮在真实浏览器中的点击反馈，需要用户在 5173 页面确认。
