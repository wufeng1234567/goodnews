# Phase 8 过程与技术记录

时间：2026-11-16

## 1. 四条技术路线对比

| 路线 | 速度 | 稳定性 | 依赖 | 结论 |
|---|---|---|---|---|
| 纯 HTTP 签名（catbus） | 快（毫秒级分页） | 取决于签名维护 | Node 22，无浏览器 | **推荐** |
| CDP + 硬件点击（dsh-xhs-search） | 慢（25 秒/篇） | 高，接近真人 | Chromium + Win32 | 备选 |
| Playwright 直接跳 URL（现状） | 慢 | 低，必触发 300013 | Chromium | **停止使用** |
| 商业 API | 快 | 高 | 付费、外部服务 | 不用于自建 |

## 2. catbus 的实现要点（可移植）

从 `src/platforms/xhs/web/client.ts` 与 `js.ts` 确认：

1. **必备 Cookie**
   - `a1`（长度必须 52，签名会打进 mns 包）
   - `web_session`
   - 其余 cookie 除 `acw_tc` 外都放 `.xiaohongshu.com`

2. **签名输入**
   - `api`（含 query）
   - `data`（GET 为空串，POST 为紧凑 JSON）
   - `cookie`（document.cookie 形式）
   - `a1`、`b1`、`dslPair`、`tier`
   - 设备上下文：`now`、`version`、`loadts`、`seq`、`envConst`、`envFpTail`、`webBuild`、`signVersion`、`appId`、`platform`、`deviceTag`、`webSsk`

3. **安全程序 `_dsl`**
   - 请求 `https://as.xiaohongshu.com/api/sec/v1/ds?appId=xhs-pc-web`
   - 从返回程序中提取 `function getdss() { return '<数字>' }`
   - 缓存 5 分钟

4. **签名执行**
   - `signFull(input)` 通过 `node:vm` 执行上游 `xhs_core/js/sign.js`
   - `checkSign` 校验 `x-s` 前缀 `mns{tier}_` 与长度（PC 分档：0101→205、0201→208、0301→200）
   - 生成 `x-s`、`x-t`、`x-s-common`

5. **额外头**
   - 部分接口需要 `x-rap-param`：`homefeed`、`search/notes`、`user_posted`、`feed`、`comment/post`
   - `homefeed`、`feed` 还需要 `xy-direction`（murmurHash3(userId) % 100 + 1）
   - 请求头顺序按实抓固定（`PC_ORDER`）

6. **风控码映射**
   - `300012` / `300013` / `300015` / `461` / `471` → 人机验证（captcha）
   - `300011` → 账号被限制（blocked）
   - `406` / `429` → 限流

## 3. dsh-xhs-search 的关键经验

- 直接跳笔记 URL → `300013`，整个标签页被重定向，之后连搜索都失效。
- 正确姿势：从搜索页点卡片进入详情，不直接 `goto` 笔记 URL。
- 详情浮层“先挂载、后填数据”，必须轮询到标题/数字填充完成再读。
- 限速默认：两篇间隔 25 秒、每小时 60 篇、前 2 篇双倍间隔、触发后 20 分钟起步降温。

## 4. 落地建议（供后续实施）

**方案 A（推荐）：依赖 catbus-cli**
- `npm i -g catbus-cli` 或作为本地依赖。
- 使用 `catbus xhs item get <url>` / `catbus xhs comment list <item> --all -o jsonl`。
- 项目内只负责调用 CLI、解析 JSON、落库，不再维护签名。
- 风险：多一个外部进程；需确认目标平台命令的实际输出字段。

**方案 B（无外部进程）：移植 catbus 的 xhs 签名模块**
- 移植 `client.ts`、`js.ts`、`state.ts`、`profile.ts` 及其静态 JS 资源。
- 工作量大，但完全本地化、可定制错误码。
- 需要保留上游 MIT 许可证声明。

**方案 C（兜底）：CDP 真实点击**
- 只作为签名失效时的降级，不作为主路径。
- 严格限速，禁止直接跳笔记 URL。

## 5. 与当前实现的差距

- 当前 `xiaohongshu.ts` 直接 `page.goto(笔记 URL)`，正是 300013 的诱因。
- 当前没有签名能力，只能靠页面 XHR，速度受滚动与点击限制。
- 当前没有 `x-rap-param` / `xy-direction`，即使拿到签名也可能被部分接口拒绝。