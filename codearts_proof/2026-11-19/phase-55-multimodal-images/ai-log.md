# 交互摘要（2026-11-19，phase-55）

## 关键提问

1. 「他说看不到图片本身」到底指什么？
2. 之前的实现是不是只把 OCR 文字给了模型？
3. DeepSeek 现在的 API 到底支不支持图片输入？

## 回答与验证

### 1. 「看不到图片本身」指什么

之前模型收到的只有两样东西：用户文字 + `[图片文字：...]` 的 OCR 结果 + 文件名/URL。提示词又明确要求它「不能声称看过图片」，所以它只能说「我只能看到 OCR 文字」。这不是模型能力问题，是我们没把图片传给它。

### 2. 实测 DeepSeek API

`GET /models`：

```json
{"id":"deepseek-flash","name":"DeepSeek-V4.1-Flash","context_window":1048576,
 "input_modalities":["text","image"],"output_modalities":["text"]}
```

带图片的请求返回 200，`reasoning_content` 里已经出现「用户提供了一张图片」。

### 3. 代码缺口

`LlmClient.toApiMessages` 只会输出 `{ role, content: string }`，`LlmMessage.content` 类型也是 `string`。即使 API 支持，代码也从未发送 `image_url` 结构。

## 方案

### A. 多模态消息结构

```ts
export type LlmContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; imageUrl: string }

export type LlmMessage = { content: string | LlmContentPart[]; ... }
```

`toApiMessages` 负责转成 OpenAI 兼容的 `{ type: 'image_url', image_url: { url } }`。

### B. 能力探测，而不是硬编码

`LlmClient.supportsVision()` 读 `/models` 的 `input_modalities`，缓存 5 分钟。只有返回包含 `image` 才内联图片；否则退回「只发 OCR 文本」。

这样本地模型（可能不支持视觉）不会被图片请求打挂。

### C. 传图协议

- 前端 `streamAgentRun` 新增 `imageIds`，由 `attachments.filter(kind === 'image').map(id)` 得到；
- 后端 `runSchema` 接收 `imageIds`（最多 6 个）；
- runtime 的 `buildMessages` 根据 `supportsVision()` 决定是否调用 `loadImageParts`，把图片读成 `data:image/png;base64,...`；
- 单张上限 4MB、最多 4 张，超过就跳过（仍可用 OCR 文本）。

### D. OCR 降级为辅助

OCR 不删，继续保留：对不支持视觉的模型、超过大小限制的图片、纯文字截图，OCR 仍然有效。提示词改为「如果图片已附上就可以直接描述；只有文件名时不要假装看见」。

## 为什么把历史读取抽出去

`runtime.ts` 有 `max-lines: 700`。新增图片逻辑会超限，把 `readRecentMessages` / `readHistory` 抽到 `agent/message-history.ts`、把图片读取抽到 `agent/image-parts.ts`，runtime 净减约 20 行。