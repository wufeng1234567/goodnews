# 验证记录（2026-11-19，phase-55）

## 1. DeepSeek 模型能力（真实响应）

```
GET https://api.deepseek.com/models  ->  200
{"id":"deepseek-flash","name":"DeepSeek-V4.1-Flash","context_window":1048576,
 "input_modalities":["text","image"],"output_modalities":["text"]}
```

## 2. 直接带图片的 chat/completions

```
POST https://api.deepseek.com/chat/completions  ->  200
messages: [{ role:'user', content:[{type:'text'}, {type:'image_url'}] }]
reasoning_content: "1. **分析用户请求**：用户提供了一张图片，并问..."
```

## 3. 端到端 Agent 链路（本机 3100）

请求：

```json
{
  "message": "这张图里写了什么？只列出前两条内容，不要解释。",
  "imageIds": ["5bb73eb2-ae97-40de-85c2-84167f753801"]
}
```

真实输出：

```
STATUS 200
MS 1994
EVENTS run_started,status,reasoning_delta,text_delta,reasoning_done,run_finished
ANSWER 1. 百度百科介绍“蓝”字的读音、字形与本义。 baike.baidu.com
       2. 百度百科介绍蓝色这一颜色及其名称来源。 baike.baidu.com
```

说明：本条消息没有携带任何 OCR 文本，模型只可能从图片本身读到这些内容。

## 4. 类型检查

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

## 5. 单元测试

```
$ pnpm exec vitest run
Test Files  31 passed (31)
     Tests  215 passed (215)
```

新增：

```
✓ toApiMessages > keeps plain string content
✓ toApiMessages > maps multimodal content to OpenAI image_url parts
✓ toApiMessages > keeps tool calls on assistant messages
✓ loadImageParts > returns nothing without a data dir
✓ loadImageParts > skips ids that are not upload ids
✓ loadImageParts > reads an uploaded image as a data URL
```

## 6. Lint

```
$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
```

两条为改动前已存在的 warning。

## 7. 构建

```
$ pnpm build
apps/web build: ✓ built in 3.06s
apps/web build: Done
```

## 8. 行为矩阵

| 模型能力 | 图片大小 | 实际发送 |
|---|---|---|
| 支持图片（DeepSeek-V4.1-Flash） | ≤ 4MB | 文字 + `image_url` data URL + OCR（若有） |
| 支持图片 | > 4MB | 文字 + OCR 文本（不内联图片） |
| 不支持图片 | 任意 | 文字 + OCR 文本 |
| 无 `dataDir`（测试） | 任意 | 文字 + OCR 文本 |