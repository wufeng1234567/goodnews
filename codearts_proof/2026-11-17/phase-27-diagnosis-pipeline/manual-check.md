# 验证记录（2026-11-17，P2）

命令均在 `D:\goodnews\goodnews_ts` 执行，输出为真实摘要。

## 1. 类型检查

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

## 2. Pipeline 单测

```
$ pnpm exec vitest run apps/server/tests/diagnosis-pipeline.test.ts --reporter=verbose
 ✓ runs the seven stages in a fixed order
 ✓ assembles a card and persists it without network access
 ✓ keeps parse failure recoverable with rule-based extraction
 ✓ builds a Chinese query from entities and question type
 ✓ falls back to the first claim when no entity is usable
 ✓ tags an empty result as unverified
 ✓ tags statement analysis without a YouTube hit
 ✓ explains the headline for each outcome

 Test Files  1 passed (1)
      Tests  8 passed (8)
```

## 3. 全量测试

```
$ pnpm exec vitest run --reporter=dot

 Test Files  19 passed (19)
      Tests  126 passed (126)
 Duration  6.34s
```

对比：P1 结束时 18 文件 / 114 用例；P2 新增 1 文件 / 12 用例。

## 3.1 测试文件的类型检查

`pnpm typecheck` 的 server 脚本是 `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.test.json`，会覆盖测试文件。

首轮复核发现 `diagnosis-pipeline.test.ts` 有 1 条 `TS2532: Object is possibly 'undefined'`（`card.detectors[0].status`），已改为 `?.`。修复后再次执行：

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

## 4. 真实链路验证（临时测试，跑完已删除）

用真实 `.env` 配置（DeepSeek 官方端点）+ 内存 SQLite 跑完整 `DiagnosisService.diagnose()`：

```
[card] {
  "headline": "找到 8 条观点，但未见一手来源，建议继续核实",
  "tags": [],
  "points": 8,
  "evidence": 8,
  "domains": [
    "gov_cn:ok:6",
    "bing_zh:ok:6",
    "reuters:ok:3",
    "ap:empty:0",
    "bbc:empty:0",
    "youtube:empty:0",
    "fact_check:empty:0"
  ],
  "detectors": [
    "input_parse:ok",
    "source_retrieval:ok",
    "image_reverse:skipped",
    "context_sampling:skipped"
  ],
  "entities": ["国家统计局", "2025 年", "中国", "新能源汽车", "1600 万辆"],
  "firstPoint": "中汽协称2025年新能源汽车产销量均超1600万辆"
}

 ✓ produces a full card for a Chinese claim 14947ms
 Test Files  1 passed (1)
      Tests  1 passed (1)
```

核对点：

- 7 个域全部执行，返回结构与旧实现一致。
- detectors 顺序仍为 `input_parse → source_retrieval → image_reverse → context_sampling`。
- `points.length === evidence.length`（8 = 8）。
- `tags` 为空：旧逻辑下 gov_cn 域命中的链接不在 `.gov.cn` 域内，被 `identityOf` 判为 media，因此不触发 `no_issue_found`；questionType 非 statement，也不触发 `speech_attribution`。与改造前逻辑一致，非回归。
- 总耗时约 15s，与改造前量级相当。

## 5. Lint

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

3 条全部是既有前端问题，本阶段未改动前端文件。P2 新增代码无 lint 告警（首次运行曾有 2 个 `import()` 类型注解告警，已修复）。

## 6. 变更清单

```
M  apps/server/src/services/diagnosis/service.ts            # 292 -> 24 行
?? apps/server/src/services/diagnosis/pipeline/             # 9 个新文件
?? apps/server/tests/diagnosis-pipeline.test.ts
?? codearts_proof/2026-11-17/phase-27-diagnosis-pipeline/
```

未提交 commit（用户未要求）。