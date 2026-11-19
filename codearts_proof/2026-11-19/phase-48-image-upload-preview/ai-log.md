# AI 交互摘要（2026-11-19，phase-48）

## 后端

新增 `POST /api/v1/uploads` 与 `GET /api/v1/uploads/:id`：

- 接收 `{ name, mime, data(base64) }`，校验 mime 白名单与 8MB 上限；
- 文件以 UUID 命名存到 `DATA_DIR/uploads`，不保存原始文件名，避免路径穿越；
- 读取接口校验 UUID 格式，命中后设置 `content-type` 与长缓存头。

## 前端

1. `ImagePreview.vue`：Teleport 到 body 的遮罩层，滚轮缩放（0.5–4 倍）、拖拽平移、双击重置、Esc/点击遮罩关闭。
2. `ChatComposer`：
   - 左下角回形针按钮 + 隐藏 `input[type=file]`；
   - textarea 监听 `paste`，自动提取剪贴板图片；
   - 缩略图行，支持删除与点击预览；
   - 上传中禁用发送，发送后清空附件。
3. 发送链路：`ChatMessage.attachments`、`send(text, attachments)`，请求体附带 `[附件]` 说明与图片 URL。
4. `MessageBubble`：用户消息渲染附件缩略图，点击同样可缩放预览。

## 兜底

图片内容当前无法直接读取，发送时会附带：

> （图片内容暂无法直接读取，如需分析请补充文字说明。）

避免模型编造图片内容。

## 验证

- 新增 `uploads.test.ts` 3 条：上传并读取、拒绝非图片、拒绝非法 id；
- 全量 26 文件 / 183 用例通过，typecheck / lint / build 全绿。