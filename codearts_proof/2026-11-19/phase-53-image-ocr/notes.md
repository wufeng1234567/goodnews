# 实现记录（2026-11-19，phase-53）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/server/src/services/ocr/service.ts` | 新增：Windows OCR 调用、输出解析、文本清洗 |
| `apps/server/src/api/routes/uploads.ts` | `UploadedFile.ocrText`；图片上传后同步 OCR；会话文件描述写入 OCR 摘要；`enableOcr` 选项 |
| `apps/server/src/app.ts` | 测试环境传 `enableOcr: false` |
| `apps/server/src/services/llm/prompts/agent.ts` | 提示词区分「OCR 文本」与「视觉看图」 |
| `apps/web/src/api/resources.ts` | `UploadedFile.ocrText?` |
| `apps/web/src/composables/useAgentChat.ts` | 把 `[图片文字：xxx]` 拼进用户消息；仅对无 OCR 的图片提示补充说明 |
| `apps/server/tests/ocr.test.ts` | 新增 6 条：清洗规则 3、输出解析 2、缺文件兜底 1 |
| `apps/server/tests/__snapshots__/prompts.test.ts.snap` | 更新提示词快照 |

## 二、为什么用 PowerShell + WinRT

- Node 没有直接访问 `Windows.Media.Ocr` 的绑定；
- 系统已装 `zh-Hans-CN` 识别器（探测结果：`en-US`、`zh-Hans-CN`）；
- 通过 `execFile('powershell.exe', ...)` 调一次进程，脚本在运行时写入 `DATA_DIR/ocr/windows-ocr.ps1`；
- 不新增 npm 依赖、不联网、不启动常驻服务。

## 三、坑与修复

1. **`StorageFile.GetFileFromPathAsync` 报「指定的路径无效」**
   - PowerShell 5.1 + WinRT 在这个环境下解析路径失败（错误信息里还带 `UNABLE_TO_MASK_PATH`）；
   - 改用 `[System.IO.File]::ReadAllBytes` + `InMemoryRandomAccessStream` + `DataWriter`，绕开文件 API，一次通过。
2. **`String.raw` 模板里写反引号会截断模板**
   - PowerShell 的 `IAsyncOperation\`1` 含反引号，直接写进模板字符串导致语法错误；
   - 改用字符串数组 `join('\n')`，脚本可读性也更好。
3. **中文输出乱码风险**
   - 脚本开头加 `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8`，Node 端按 utf8 解码。
4. **OCR 输出逐字带空格**
   - `观 点 8 条` 需要合并中文之间的空格，但「点 8」这种中文与数字之间保留一个空格更易读；
   - 用 lookbehind/lookahead 只匹配「CJK 字符之间」的空白，数字不参与。
5. **测试不能依赖本机 PowerShell**
   - `uploadRoutes` 增加 `enableOcr` 选项，`app.ts` 在 `NODE_ENV === 'test'` 时传 false；
   - 生产/开发默认开启。
6. **上传变慢**
   - 实测 114KB 截图 OCR 约 1.1s；前端本来就有「文件上传中…」提示，暂不做异步化；
   - 超时 20s，失败返回空字符串，绝不阻塞上传。

## 四、验证

- 单元测试：6 条 OCR 测试通过；全量 30 个文件 / 207 条用例通过；
- 端到端：对本机已上传的截图重新 POST，返回 `ocrText` 213 字，耗时 1121ms；
- 识别样例（前两行）：`观点 8 条．来源 8 条` / `· 百度百科介绍 "蓝" 字的读音、字形与本义。`