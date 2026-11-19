# AI 交互摘要（2026-11-19，phase-49）

## 服务层

新增 `services/documents/service.ts`：

- `parseDocument(buffer, filename, mime)` 按扩展名/MIME 分发；
- md / txt：utf8 解码，统一换行，截断 20K；
- docx：`mammoth.convertToHtml` + `convertImage` 回调，图片转 base64 收集，HTML 去标签得纯文本；
- pdf：`PDFParse` 的 `getText()`，返回文本与页数；
- 未知类型抛「不支持的文档类型」。

## 上传接口

`POST /uploads` 扩展：

- 图片仍走原逻辑（8MB）；
- 文档按扩展名白名单（pdf/docx/md/txt），上限 20MB；
- 文档解析成功返回 `kind: 'document'`、`docKind`、`text`（截断 12K 传输）、`images`（内嵌图片已另存为 UploadedFile）；
- 读取接口同时支持图片与原始文档下载。

## 前端

- `ChatComposer` 的 accept 扩展为 `image/*,.pdf,.docx,.md,.markdown,.txt`；
- 附件按 `kind` 渲染：图片显示缩略图，文档显示「类型 + 文件名」卡片；
- 发送时把文档文本拼进消息：

```
[文档：note.md]
<文本>

[附件]
1. note.md：/api/v1/uploads/...
```

- 只有图片时才附加「图片内容暂无法直接读取」的兜底提示。

## 验证

- `documents.test.ts` 4 条：md、txt、超长截断、不支持类型；
- `uploads.test.ts` 4 条：图片上传读取、md 文档解析、拒绝 exe、拒绝非法 id；
- 全量 27 文件 / 188 用例通过。