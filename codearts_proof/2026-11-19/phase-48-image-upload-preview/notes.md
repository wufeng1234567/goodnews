# 实现记录（2026-11-19，phase-48）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `api/routes/uploads.ts` | 新增上传与读取接口 |
| `app.ts` | 注册 `uploadRoutes` |
| `apps/web/src/api/resources.ts` | `UploadedFile` 类型与 `uploadImage()` |
| `apps/web/src/components/ImagePreview.vue` | 缩放/拖拽预览组件 |
| `ChatComposer.vue` | 图片选择、粘贴、缩略图、删除、预览、上传中状态 |
| `useAgentChat.ts` | `send(text, attachments)`，消息与请求体带附件 |
| `types/agent.ts` | `ChatMessage.attachments` |
| `MessageBubble.vue` | 用户消息附件缩略图与预览 |
| `chat/index.vue` | `handleSend` 透传附件 |
| `tests/uploads.test.ts` | 3 条接口测试 |

## 二、为什么用 base64 而不是 multipart

- 不引入 `@fastify/multipart`，避免新依赖与插件注册；
- 前端 `FileReader` 直接转 DataURL，实现简单；
- 8MB 图片转 base64 约 11MB，路由单独设置 `bodyLimit: 12MB`，不影响其它接口。

## 三、安全设计

1. mime 白名单只允许四种图片格式；
2. 文件名由 UUID 生成，不落原始文件名；
3. 读取时用正则校验 UUID，杜绝 `../` 路径穿越；
4. 写请求仍受全局 Origin 校验保护（测试需带 `origin`）。

## 四、预览组件设计

`ImagePreview` 是纯展示组件，只依赖 `src / open` 与 `close` 事件，输入框和消息气泡都能复用，符合 P6 的可复用要求。

## 五、已知限制

1. **图片内容无法识别**：当前模型不支持视觉输入，发送时只附元信息并明确提示「需补充文字说明」；
2. **只支持图片**：Word/PDF/MD 在 P4 处理；
3. **无会话归属**：附件只挂在单条消息上，会话级索引在 P5 处理；
4. 未做图片压缩，8MB 原图会直接上传。

## 六、坑

1. **上传接口被全局安全钩子拦成 403**：写请求要求 `Origin`，测试必须带 `origin: 'http://localhost:5173'`；
2. **Fastify 默认 bodyLimit 1MB**：需要在路由级设置 `bodyLimit`，否则 8MB 图片直接 413；
3. **`ChatMessage` 引用前端类型**：`types/agent.ts` 用 inline import 引用 `UploadedFile`，避免与 `api/resources` 形成运行时循环。