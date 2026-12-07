# 手工验证记录

- 日期：2026-11-19
- 环境：Windows 本机，Chrome headless（playwright-core 1.65.1），后端 3100 / 前端 5173 运行中

## 1. 链接形态实测

用 Chrome headless 打开候选链接，记录最终 URL 与页面内容：

| 候选 | 最终结果 |
| --- | --- |
| `s.weibo.com/weibo?q=#中俄美元首和平宣言#` | `https://passport.weibo.com/sso/signin...`，标题「登录 - 微博」，强制登录 |
| `m.weibo.cn/search?containerid=...q=中俄美元首和平宣言` | 标题「中俄美元首和平宣言」，正文含央视新闻等微博，无登录提示 |
| `m.weibo.cn/search?containerid=...q=#中俄美元首和平宣言#` | 标题「#中俄美元首和平宣言#」，展示阅读量 2226.8 万 / 讨论量 4064 / 主持人：央视新闻 |
| `s.weibo.com/top/summary` | 标题「微博搜索-热搜榜」，榜单可见，但词条搜索仍需登录 |

结论：选择 `m.weibo.cn` 裸词条搜索链接。

## 2. 静态校验

### `pnpm typecheck`

```
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

### `pnpm lint`

```
✖ 2 problems (0 errors, 2 warnings)
```

两条均为既存警告：`CollapsibleCard.vue` 的 `vue/require-default-prop`、`MarkdownBody.vue` 的 `vue/no-v-html`。

### `pnpm build`

```
apps/web build: ✓ 125 modules transformed.
apps/web build: ✓ built in 3.11s
apps/web build: Done
```

## 3. 单元测试

仓库根执行：

```
$ pnpm vitest run apps/server/tests/ingest.test.ts
 ✓ apps/server/tests/ingest.test.ts (8 tests) 56ms
 Test Files  1 passed (1)
      Tests  8 passed (8)
```

全量：

```
$ pnpm test
 Test Files  37 passed (37)
      Tests  260 passed (260)
```

## 4. 真实采集与数据核查

触发采集（带上 Origin 以通过写操作校验）：

```
$ curl -X POST -H "Origin: http://127.0.0.1:5173" \
    http://127.0.0.1:3100/api/v1/sources/src-weibo-hot/collect
{"sourceId":"src-weibo-hot","sourceName":"微博热搜","fetched":30,"inserted":10,"duplicated":20,"failed":0}
```

说明：迁移回填后的历史词条命中新 hash，20 条判重、10 条新上榜词条入库，没有产生重复行。

库内检查：

```
weibo docs 40
baidu links 0
m.weibo links 40
other []
```

## 5. 前端点击验证

用 headless Chrome 打开 `http://127.0.0.1:5173/collect`，读取表格中「来源 = weibo」的链接：

```
中俄美元首和平宣言 → https://m.weibo.cn/search?containerid=100103type%3D1%26q%3D%E4%B8%AD... 
特朗普登上空军一号挥手告别 → https://m.weibo.cn/search?containerid=...
建设亚太共同体续写亚太奇迹新篇章 → https://m.weibo.cn/search?containerid=...
```

打开第一条后的落地结果：

```
url:   https://m.weibo.cn/search?containerid=100103type%3D1%26q%3D%E4%B8%AD%E4%BF%84...
title: 中俄美元首和平宣言
text:  综合 实时 用户 图片 视频 ... 央视新闻 4小时前 ... 【#中俄美元首和平宣言#】...
```

- 最终 URL 为微博域，未出现百度。
- 无登录墙，正文为相关微博内容。

## 6. 截图

- `screenshots/collect-weibo-links.png`：修复后 `/collect` 列表。
- `screenshots/weibo-target-page.png`：点击列表第一条后的落地页。
- `screenshots/weibo-m-topic.png`、`weibo-m-weibo.png`：链接形态对比验证。
- `screenshots/weibo-s-top.png`：PC 热搜榜对照（词条搜索仍要求登录）。

截图均为公开热搜内容，不含账号信息、Cookie 或密钥。