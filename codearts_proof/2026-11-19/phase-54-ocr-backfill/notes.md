# 实现记录（2026-11-19，phase-54）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/server/src/api/routes/uploads.ts` | 新增 `POST /uploads/:id/ocr`；识别成功后回写 `session_files.description` |
| `apps/web/src/api/resources.ts` | 新增 `recognizeUpload(id)` |
| `apps/web/src/composables/useAgentChat.ts` | 发送前对缺少 `ocrText` 的图片并发补识别 |
| `apps/server/tests/uploads.test.ts` | 新增 2 条：关闭 OCR 时返回空串、非法 id 返回 400 |

## 二、为什么用「补识别」而不是「重新上传」

- 用户已经上传了 3 次，再让他上传一次是重复劳动；
- 历史会话里的图片文件仍在 `uploads/` 目录，只要知道 id 就能识别；
- 补识别接口是幂等的：识别结果写回数据库，第二次发送不再重复计算（前端拿到 `ocrText` 后跳过）。

## 三、坑与修复

1. **时序：上传早于服务重启**
   - `tsx watch` 重启需要时间，用户在新代码生效前上传，OCR 自然不会执行；
   - 这不是实现错误，但说明「只在写入时做一次」的设计太脆。
2. **前端旧 bundle**
   - 数据库里用户消息仍是 phase-52 的文案，说明浏览器加载的是旧代码；
   - 修复代码后需要刷新页面；这一点无法由后端解决。
3. **不要用 `GET` 做 OCR**
   - OCR 有计算成本且会写库，放在 `POST /uploads/:id/ocr`，避免预览图片时被反复触发。
4. **补识别并发**
   - 一次发送多张图时用 `Promise.all`，单张失败不影响其他；
   - 每张都有 20s 超时兜底，最坏情况 20s 后继续发送。
5. **数据库更新范围**
   - `UPDATE session_files SET description = ? WHERE upload_id = ?`，按 `upload_id` 更新，兼容同一文件被多个会话引用的情况（当前每个上传 id 唯一）。

## 四、验证

- 补识别接口：对用户上传的 `5bb73eb2...png` 返回 213 字，耗时约 1.1s；
- 数据库：该文件 `description` 已从「用户单独上传的图片」变为「图片文字：观点 8 条…」；
- 单元测试：新增 2 条，全量 30 个文件 / 209 条用例通过。