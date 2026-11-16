# Phase 8 AI 交互记录

时间：2026-11-16

## 检索方式

使用 GitHub Search API 检索并记录 star / 更新时间：

- `q=xiaohongshu spider`（49 个结果，按 star 排序）
- `q=xhs crawler`（101 个结果，按更新时间排序）
- `q=小红书 爬虫`（236 个结果，按更新时间排序）

## 候选与初步判断

| 仓库 | 语言 | 最近更新 | 判断 |
|---|---|---|---|
| cv-cat/catbus | TypeScript | 2026-11-16 | **最推荐**：纯 HTTP 签名，无浏览器，MIT，支持 xhs 搜索/评论 |
| BaxterL/dsh-xhs-search | TypeScript | 2026-11-10 | 次选：CDP + 硬件点击 + DOM，稳定但慢（25 秒/篇） |
| lixi5338619/lxSpider | Python | 2024-05 后停更 | 签名已过时，不推荐 |
| Big-Buffer/XiaohongshuSpider | Python | 2022 后停更 | 过时，不推荐 |
| mashukui/xhs_one_spider | Python | 2026-11 | GUI 工具，偏下载/导出，闭源分发 |
| justoneapi / getoneapi / galaxysapi | 多语言 | 2026-11 | 商业 API，需付费，外部依赖，不适合自建 |
| luckfexuanxuan-code/xhs-api-service | — | 2026-11 | 商业 API 引流仓库，算法未开源 |

## 关键发现

1. **catbus 明确“No browser, no Python”**，用网页同款签名直接发 HTTP，Node 22 即可运行。
2. catbus 的 xhs 实现位于 `src/platforms/xhs/web/`：
   - `client.ts`：签名、请求头顺序、cookie 域、风控码处理
   - `js.ts`：`signFull` / `checkSign` / `rapParam`，通过 `node:vm` 执行上游签名 JS
   - `state.ts` / `profile.ts`：设备指纹与请求头模板
3. **dsh-xhs-search 的 README 直接解释了我们的 300013**：
   - 直接跳笔记 URL 会触发 `安全限制 300013` / `error_code=300031`，整页被重定向；
   - CDP 合成点击前几次有效，之后会被识别；
   - `/api/sns/web/v1/feed` 一律 500；
   - 推荐只点搜索页卡片、DOM 读取，并严格限速（25 秒/篇、60 篇/小时）。

## 结论

- 速度优先、可长期维护：走 **catbus 纯 HTTP 签名**。
- 稳定优先、可接受慢：走 **CDP 真实点击 + 限速**。
- 现有 Playwright 直接 `goto` 笔记 URL 的做法应停止，它是 300013 的直接诱因。