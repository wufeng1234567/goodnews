# 验证记录（2026-11-19，phase-53）

## 1. 系统 OCR 能力探测

```
$ powershell -NoProfile -Command '[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | % { $_.LanguageTag }'
en-US
zh-Hans-CN
```

## 2. 端到端上传验证（真实运行中的后端 3100）

对已上传的截图重新 POST `/api/v1/uploads`：

```json
{
  "status": 200,
  "ms": 1121,
  "chars": 213,
  "head": "观点 8 条．来源 8 条\n· 百度百科介绍 \" 蓝 \" 字的读音、字形与本义。\n· 百度百科介绍蓝色这一颜色及其名称来\n汉语国学介绍 \" 蓝 \" 字的读音部首与字义。\nbaike.baidu.com\nbaike.baidu.com\nhan"
}
```

结论：上传接口返回体包含 `ocrText`，中文识别可用，耗时约 1.1s。

## 3. 类型检查

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

## 4. 单元测试

```
$ pnpm exec vitest run
Test Files  30 passed (30)
     Tests  207 passed (207)
```

新增 `apps/server/tests/ocr.test.ts`（6 条）：

```
✓ cleanOcrText > joins Chinese characters split by OCR spaces
✓ cleanOcrText > keeps spaces between latin words
✓ cleanOcrText > drops empty lines and trims each line
✓ parseOcrOutput > returns an empty string when the marker is missing
✓ parseOcrOutput > extracts text after the marker
✓ recognizeImage > returns an empty string for a missing file
```

提示词快照已更新：

```
$ pnpm exec vitest run apps/server/tests/prompts.test.ts -u
Snapshots  1 updated
```

## 5. Lint

```
$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

两条为改动前已存在的 warning（`CollapsibleCard.vue`、`MarkdownBody.vue`）。

## 6. 构建

```
$ pnpm build
apps/web build: ✓ built in 2.73s
apps/web build: Done
```

## 7. 行为核对

| 场景 | 结果 |
|---|---|
| 上传含文字的截图 | 返回 `ocrText`，随消息进入上下文 |
| 上传纯图片（无文字） | `ocrText` 为空，前端提示「部分图片未识别出文字」 |
| OCR 超时 / 失败 | 返回空字符串，上传仍然 200 |
| 测试环境 | `enableOcr: false`，不调用 PowerShell |
| 非 Windows | `recognizeImage` 直接返回空 |