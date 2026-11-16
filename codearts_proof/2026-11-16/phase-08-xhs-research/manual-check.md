# Phase 8 调研验证记录

时间：2026-11-16

## 1. GitHub 检索

```text
GET /search/repositories?q=xiaohongshu+spider&sort=stars   -> total_count 49
GET /search/repositories?q=xhs+crawler&sort=updated        -> total_count 101
GET /search/repositories?q=小红书+爬虫&sort=updated        -> total_count 236
```

## 2. 关键仓库证据

### cv-cat/catbus

- 语言 TypeScript，624 stars，MIT，`pushed_at` 2026-11-16。
- README 原文：
  > **No browser, no Python.** catbus signs requests the way the web page does and speaks plain HTTP. Node is all you need.
- 目录 `src/platforms/xhs/web/` 含 `client.ts`、`js.ts`、`state.ts`、`profile.ts`、`commands.ts`。
- `client.ts` 关键逻辑：
  - `requireSession()` 要求 `a1` 长度 52、存在 `web_session`；
  - `pcSignedHeaders()` 生成 `x-s` / `x-t` / `x-s-common`；
  - `RAP_PATHS` 含 `comment/post`，`XY_PATHS` 含 `feed`；
  - 风控码：`300012/300013/300015/461/471 -> captcha`，`300011 -> blocked`。
- `js.ts` 关键逻辑：
  - `signFull` 通过 `node:vm` 执行上游 `sign.js`；
  - `checkSign` 校验 `mns{tier}_` 前缀与长度；
  - `rapParam` 生成 `x-rap-param`，要求以 `ByQ` 开头；
  - `_dsl` 从 `as.xiaohongshu.com/api/sec/v1/ds?appId=xhs-pc-web` 提取 `getdss()`。

### BaxterL/dsh-xhs-search

- 语言 TypeScript，2026-11-10 更新，MIT。
- README 原文：
  > 直接跳笔记 URL → `安全限制 300013` / `error_code=300031`，整个标签页被重定向，之后连搜索都失效。
  > 详情接口 `/api/sns/web/v1/feed` 一律 500。
  > 两篇笔记之间 25 秒；每小时上限 60 篇。
- 结论：与本地 300013 现象完全吻合，说明当前 Playwright 直接跳 URL 的路线不可取。

## 3. 不可用 / 不推荐

- `lixi5338619/lxSpider`：2024-05 后无提交，签名大概率过期。
- `Big-Buffer/XiaohongshuSpider`：2022 后停更。
- justoneapi / getoneapi / galaxysapi：商业 API，需付费与外部服务，不符合本地自建。
- `mashukui/xhs_one_spider`：GUI 分发工具，非可复用库。

## 4. 结论

1. **catbus 是当前最匹配的方案**：纯 HTTP、无浏览器、TypeScript、MIT、2026 年持续维护。
2. 现有 Playwright 直接跳笔记 URL 的做法应停止。
3. 若短期无法接入 catbus，可先改为“搜索页点卡片 + 严格限速”的 CDP 方案，但速度仍慢。

## 5. 未验证事项

- 尚未实际安装 catbus 并跑通小红书评论采集（本次目标为调研与记录）。
- catbus 的 xhs `comment list --all` 输出字段、分页上限、登录迁移方式尚未实测。
- 需要用户确认是否允许引入 `catbus-cli` 作为依赖。