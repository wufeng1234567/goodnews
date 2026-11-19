# 验证记录（2026-11-17）

所有命令均在 `D:\goodnews\goodnews_ts` 执行，输出为真实摘要，密钥一律脱敏。

## 1. P0 网关能力探测（临时脚本，跑完已删除）

脚本只输出配置来源与 Key 长度/前缀，不打印 Key 本身。

```
[config] baseUrl = https://api.deepseek.com
[config] model   = deepseek-flash
[config] apiKey  = len 35 | sk- prefix: true
[config] provider= deepseek
[models] HTTP 200, count=2
[models.ids] ["deepseek-flash","deepseek-v4-pro"]
[tools] HTTP 200
[tools.tool_calls] [{"index":0,"id":"call_00_...","type":"function","function":{"name":"add","arguments":"{\"a\": 2, \"b\": 2}"}}]
[tools.content] ""
[tools.finish_reason] tool_calls
[tools/search] HTTP 200, results=3
[tools/search.sample] {"title":"2025年产销累计完成3453.1万辆和3440万辆 中国汽车产销量连续17年全球第一-上海证券报·中国证券网","url":"https://m.cnstock.com/commonDetail/619483"}
```

结论：

- function calling **可用**（`finish_reason = tool_calls`）。
- DeepSeek 官方 `/tools/search` **可用**，返回真实结果。
- 证明 P3 可以直接接工具调用与官方搜索，不必只依赖 HTML 抓取兜底。

## 2. 类型检查（通过）

```
$ pnpm typecheck
apps/server typecheck$ tsc -p tsconfig.json --noEmit && tsc -p tsconfig.test.json
apps/web typecheck: Done
apps/server typecheck: Done
packages/contracts typecheck: Done
```

## 3. 单元测试（通过）

```
$ pnpm exec vitest run --reporter=dot
 ✓ apps/server/tests/prompts.test.ts (8 tests)
 ✓ apps/server/tests/agent.test.ts (11 tests)
 ✓ apps/server/tests/db.test.ts
 ...
 Test Files  18 passed (18)
      Tests  114 passed (114)
```

- 改造前基线：17 个文件 / 105 个用例，其中 `db.test.ts` 1 个失败。
- 改造后：18 个文件 / 114 个用例全过（新增 8 个 prompt 用例 + 1 个兜底文案语言用例）。
- 快照首次运行写入 `apps/server/tests/__snapshots__/prompts.test.ts.snap`（3 条）。

## 4. 真实模型行为验证（临时 live 测试，跑完已删除）

```
$ pnpm exec vitest run apps/server/tests/tmp-live-prompt.test.ts --reporter=verbose

[zh answer] 我可以帮你采集B站、抖音、小红书的评论，抓取头条和百度热榜，评估内容质量，并对某条消息或说法做溯源分析、给出可追溯的证据链，最后导出报告。
 ✓ answers in Chinese for a Chinese question 2300ms

[en answer] I can collect comments from Bilibili, Douyin and Xiaohongshu links, fetch Toutiao and Baidu hot lists, trace claims back to their original sources with an evidence chain, and export the results as rep
 ✓ answers in English for an English question 827ms

[parse answer] {"entities":[{"name":"国家统计局","type":"organization"},{"name":"2025 年","type":"time"},{"name":"中国","type":"location"},{"name":"新能源汽车","type":"other"},{"name":"1600 万辆","type":"number"}],"claims":["国家统计局今天发布数据","2025 年中国新能源汽车产量达到 1600 万辆"]}
 ✓ keeps extracted values in Chinese while keys stay English 1302ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
```

结论：全英文提示词下语言跟随生效；结构化抽取保持「键英文、值原文语言」。

## 5. Lint（1 个既有 error，本轮未引入）

```
$ pnpm lint
apps/web/src/components/CollapsibleCard.vue
  8:5  warning  Prop 'subtitle' requires default value to be set
apps/web/src/views/chat/components/MarkdownBody.vue
  14:30  warning  'v-html' directive can lead to XSS attack
apps/web/src/views/diagnose/index.vue
  701:1  error  File has too many lines (717). Maximum allowed is 700

✖ 3 problems (1 error, 2 warnings)
```

`git status --short` 显示本轮只改了 server 侧 4 个文件 + 新增 prompts 目录与测试，`views/diagnose/index.vue` 未在变更列表中，因此该 error 为既有问题。留待 P2 前端拆分时处理。

## 6. 变更清单确认

```
$ git status --short
 M apps/server/src/agent/runtime.ts
 M apps/server/src/services/diagnosis/parser.ts
 M apps/server/src/services/diagnosis/points.ts
 M apps/server/tests/db.test.ts
?? apps/server/src/services/llm/prompts/
?? apps/server/tests/__snapshots__/
?? apps/server/tests/prompts.test.ts
?? codearts_proof/2026-11-17/phase-26-info-analysis-pipeline-plan/
```

未提交 commit（用户未要求）。