# 需求记录（2026-11-19，phase-49）

## 来源

`/goal` P4：Word / PDF / MD 解析与内嵌图片提取。

## 目标

1. 支持 md / txt / docx / pdf 上传；
2. 提取纯文本供 LLM 使用；
3. docx 内嵌图片能提取并作为独立附件；
4. 前端显示文档类型与文件名，发送时把文本带给模型。

## 依赖决策

- `mammoth`：docx → HTML/文本，并支持图片回调；
- `pdf-parse` 2.4.5：PDF 文本提取，内部使用 pdfjs；
- md / txt 不引入依赖，直接 utf8 解码。