# 实现记录（2026-11-19，phase-49）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/server/package.json` | 新增 `mammoth`、`pdf-parse` |
| `services/documents/service.ts` | 新增文档解析 |
| `api/routes/uploads.ts` | 支持文档上传与解析、内嵌图片另存 |
| `apps/web/src/api/resources.ts` | `UploadedFile` 增加 kind/text/docKind/images；`uploadFile` |
| `ChatComposer.vue` | accept 扩展、文档卡片、上传任意支持类型 |
| `useAgentChat.ts` | 发送时拼接文档文本，仅图片时给读取兜底 |
| `MessageBubble.vue` | 文档附件卡片 |
| `tests/documents.test.ts` | 4 条 |
| `tests/uploads.test.ts` | 增加 md 解析用例；不支持类型改为 exe |

## 二、为什么 docx 用 mammoth

- 纯 JS，无原生依赖；
- `convertToHtml` 能同时拿到文本与图片回调；
- `extractRawText` 不含图片，满足不了「解析内嵌图片」的要求。

## 三、为什么 PDF 只有文本、没有图片

`pdf-parse` 只做文本提取。PDF 内嵌图片需要 pdfjs 的 operator list 逐页提取，工作量和稳定性风险都高，本轮先保证文本可用；docx 内嵌图片已完整支持。

## 四、安全与限制

| 项 | 限制 |
|---|---|
| 图片 | png/jpeg/webp/gif，≤ 8MB |
| 文档 | pdf/docx/md/txt，≤ 20MB |
| 文本 | 服务端截断 20K，传输截断 12K |
| 文件命名 | UUID，不落原始名，防路径穿越 |

## 五、坑

1. **`pdf-parse` 2.x API 变化**：不是默认函数，而是 `new PDFParse({ data })` + `getText()` + `destroy()`；
2. **mammoth 图片回调必须返回 `{ src }`**，否则图片会被丢弃；
3. **原「拒绝 text/plain」测试失效**：txt 现在是合法文档，测试改用 `.exe`；
4. **上传 bodyLimit**：30MB，覆盖 20MB 文档的 base64 膨胀。

## 六、已知限制

- PDF 内嵌图片未提取；
- 扫描版 PDF（图片型）没有 OCR，文本为空；
- 文档文本会随消息发送，长文档只带前 12K；
- 附件尚未做会话级索引（P5）。