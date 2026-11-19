# 实现记录（2026-11-19，phase-55）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/server/src/services/llm/client.ts` | `LlmContentPart`；`LlmMessage.content` 支持数组；导出 `toApiMessages`；新增 `supportsVision()`（缓存 5 分钟） |
| `apps/server/src/agent/image-parts.ts` | 新增：把上传图片读成 data URL，限制 4MB / 4 张 / 合法 UUID |
| `apps/server/src/agent/message-history.ts` | 新增：`readRecentMessages`、`readHistory`（从 runtime 抽出） |
| `apps/server/src/agent/runtime.ts` | `RunInput.imageIds`；`buildMessages` 支持多模态；`runWithTools` 先探测视觉能力；删除本地历史读取方法 |
| `apps/server/src/agent/tools.ts` | `ToolContext.dataDir` |
| `apps/server/src/app.ts` | 注入 `dataDir: env.DATA_DIR` |
| `apps/server/src/api/routes/agent.ts` | `runSchema.imageIds`（最多 6 个） |
| `apps/server/src/services/llm/prompts/agent.ts` | 附件规则改为「图片已附上就可以描述；只有文件名时不要假装看见」 |
| `apps/web/src/api/agent.ts` | `StreamHandlers.imageIds`，非空才发送 |
| `apps/web/src/composables/useAgentChat.ts` | 发送时带上图片上传 id；无 OCR 时的提示改为中性文案 |
| `apps/server/tests/llm-multimodal.test.ts` | 新增 6 条：多模态转换 3、图片读取 3 |
| `apps/server/tests/function-calling.test.ts` | 适配 `content` 联合类型（收窄后比较） |
| `apps/server/tests/__snapshots__/prompts.test.ts.snap` | 更新提示词快照 |

## 二、关键设计

### 为什么不总是发图

- 本地模型档案可能不支持图片，硬发会 400，整轮对话失败；
- `supportsVision()` 只读一次 `/models` 并缓存，额外开销可忽略；
- 探测失败按「不支持」处理，退回 OCR，行为可预期。

### 为什么用 data URL 而不是 URL

- 上传地址是 `/api/v1/uploads/{id}`，模型侧无法访问内网服务；
- data URL 自包含，符合 OpenAI 兼容协议；
- 代价是 base64 膨胀约 33%，因此限制 4MB 原图。

### 为什么保留 OCR

- 大图（>4MB）不内联，OCR 仍能提供文字；
- 不支持视觉的模型只有 OCR 可用；
- 文字类截图用 OCR 更快、更省 token。

## 三、坑与修复

1. **`LlmMessage.content` 从 string 变联合类型**
   - `function-calling.test.ts` 里 `toolResult?.content.includes(...)` 直接编译失败；
   - 用 `typeof content === 'string'` 收窄，未改产品逻辑。
2. **runtime 接近 `max-lines: 700`**
   - 新增图片逻辑后超限；
   - 抽出 `message-history.ts` 与 `image-parts.ts`，并对多余空行做了一次压缩，最终 688 行。
3. **历史消息里已经有本轮用户消息**
   - `saveMessage` 在 `buildMessages` 之前执行，history 最后一条就是本轮；
   - 直接把最后一条替换为多模态 content，避免重复追加一条用户消息。
4. **提示词不能写死「你没有视觉」**
   - 改为条件式描述，同时兼容支持与不支持图片的模型。

## 四、验证

- 直接 API：`/models` 显示 `input_modalities: ["text","image"]`；带图请求 200；
- 端到端：`POST /agent/runs` + `imageIds`，模型在 1994ms 内直接答出图片中的来源列表；
- 全量：31 个测试文件 / 215 条用例通过。