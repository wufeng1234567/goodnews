# Phase 3 笔记：采集、任务与导出

时间：2026-11-16

## 1. 结构

```text
apps/server/src/
  collectors/
    types.ts        # CollectedContent / CollectedComment
    base.ts         # 错误、JSON 安全取值、时间转换
    bilibili.ts     # URL 解析、视频、评论分页、楼中楼、纯函数解析
    douyin.ts       # URL 解析 + 明确 CAPABILITY_UNAVAILABLE
    xiaohongshu.ts  # 明确 CAPABILITY_UNAVAILABLE
    index.ts        # 平台识别与分发
  services/
    comments/service.ts    # 预览采集（落库）
    comments/job-runner.ts # 任务状态机 + AbortController
    export/writer.ts       # xlsx/md/txt
    export/service.ts      # 导出任务
    hot/service.ts         # Google News RSS
  api/routes/
    comments.ts / exports.ts / hot.ts
```

## 2. 关键决策

| 决策                                                                 | 理由                                                        |
| -------------------------------------------------------------------- | ----------------------------------------------------------- |
| 抖音/小红书直接返回 `CAPABILITY_UNAVAILABLE`                         | 没有签名/登录态时不能伪造成功；符合“能力按可用性验收”       |
| 评论解析写成纯函数                                                   | 可用 fixture 测试，不依赖网络                               |
| 采集失败区分 `PLATFORM_BLOCKED` / `NETWORK_TIMEOUT` / `EMPTY_RESULT` | 与 Agent 错误分类一致                                       |
| 任务用 `AbortController`                                             | 取消能真正中断请求，而不是只改状态                          |
| 导出先落盘再改状态                                                   | 下载时文件一定存在                                          |
| 热点链接不解码时标 `unresolved_source_link`                          | 不把 Google 跳转链接当源站                                  |
| capabilities 反映真实状态                                            | bilibili ok；douyin platform_unavailable；xhs not_installed |

## 3. 自检

```text
$ pnpm test       10 文件 / 59 用例通过
$ pnpm lint       0 error
$ pnpm build      通过

真实端到端：
B 站热门 → BV13ysJ63Eio
POST /comments/fetch -> 200，totalFetched=5
POST /exports (md)   -> completed
GET  /exports/:id/download -> 200 text/markdown
```

## 4. 已知边界

- 抖音详情/楼中楼需 websign + 登录态，未接入，能力矩阵标不可用。
- 小红书需登录态与页面上下文，可选 Playwright 未安装。
- 导出目前在主线程分批执行；25 万条压测与 worker 化留 Phase 5 验证（当前 5 万以内可用）。
- 热点只做 RSS，未做 Google 跳转解码（Phase 3 spike 未完成）。
