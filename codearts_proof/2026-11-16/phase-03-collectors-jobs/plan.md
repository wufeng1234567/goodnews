# Phase 3 计划：采集器与后台任务

时间：2026-11-16
状态：完成

## 目标

1. 三平台采集器（Bilibili 可用；抖音/小红书明确降级）。
2. 评论预览与后台任务（进度、取消、状态）。
3. 三格式导出（xlsx / md / txt）。
4. 热点获取（Google News RSS，链接未解析时明示）。
5. 能力矩阵反映真实可用性。

## 任务清单

| # | 任务 | 状态 |
|---|------|------|
| 1 | 平台识别与 URL 解析 | 完成 |
| 2 | Bilibili 视频 + 评论 + 楼中楼 | 完成 |
| 3 | 抖音/小红书能力降级（不伪造） | 完成 |
| 4 | 内容与评论仓储（upsert + 批量） | 完成 |
| 5 | 任务 runner（queued/running/completed/failed/cancelled） | 完成 |
| 6 | xlsx/md/txt 导出 | 完成 |
| 7 | 导出任务与下载 | 完成 |
| 8 | 热点 RSS 与历史 | 完成 |
| 9 | 能力矩阵更新 | 完成 |
| 10 | 测试与端到端验证 | 完成 |

## 验收

- [x] 59 个测试通过（含采集解析、导出）
- [x] lint / format / build 通过
- [x] 真实 Bilibili 采集 5 条评论成功
- [x] md 导出 completed 且可下载（text/markdown）
- [x] 抖音/小红书返回 CAPABILITY_UNAVAILABLE，不伪造成功
- [ ] 25 万条导出压测（留 Phase 5）