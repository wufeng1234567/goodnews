# AI 交互摘要

## 2026-11-19 用户反馈

> 修复微博热搜点击跳转显示 跳转的是百度热搜的bug

## 现状定位

1. `apps/server/src/services/ingest/sources.ts:84`
   - `parseWeiboHot` 把条目链接硬编码为 `https://www.baidu.com/s?wd=${title}`。
   - 注释写明原因：微博站内搜索需要登录，所以改用百度。
2. `apps/server/src/infra/db/migrations.ts` 已有 version 11 `reset_weibo_login_links`，删除过 `https://s.weibo.com/%` 的旧链接，说明历史上尝试过 PC 站内搜索但被登录墙挡住。

## 链接方案实测（Chrome headless，真实请求）

| 链接形式 | 结果 |
| --- | --- |
| `https://s.weibo.com/weibo?q=#词条#` | 跳转 `passport.weibo.com/sso/signin`，强制登录，不可用 |
| `https://m.weibo.cn/search?containerid=100103type%3D1%26q%3D词条` | 免登录，页面标题即词条，正文含相关微博，可用 |
| `https://m.weibo.cn/search?containerid=100103type%3D1%26q%3D#词条#` | 免登录，展示话题阅读量/讨论量/主持人，可用 |
| `https://s.weibo.com/top/summary` | 热搜榜本身免登录，但点击词条后仍要登录 |

结论：采用微博移动版站内搜索 `m.weibo.cn`，它在桌面浏览器同样可直接查看。

## 实现

1. 新增 `apps/server/src/services/ingest/weibo.ts`：
   - `weiboSearchUrl(word)` 统一生成 `https://m.weibo.cn/search?containerid=100103type%3D1%26q%3D{encodeURIComponent(word)}`。
2. `parseWeiboHot` 改用该函数；正文说明从「此处链接为百度搜索结果」改为「微博站内搜索结果」。
3. 迁移机制扩展：`Migration` 增加可选 `run(db)`，`runMigrations` 在 sql 之后执行，仍处于同一事务。
4. 新增 migration 12 `rebuild_weibo_hot_links`：
   - 扫描 `documents` 中 `platform='weibo'` 且 url 为百度链接的历史行；
   - 用标题重建微博链接，重算 `url_hash` 并更新；
   - 若新 hash 与其它行冲突，删除当前行避免唯一索引报错。
5. 更新 `ingest.test.ts`：
   - 断言链接为 `m.weibo.cn` 且不含 `baidu.com`；
   - 新增迁移用例：先迁移到 11、插入旧百度行、再执行 12，随后真实调用 `collectSource('src-weibo-hot')`，断言 `inserted=0 / duplicated=1`。

## 端到端验证

- 后端 tsx watch 热重载后迁移 12 自动执行，线上旧微博文档立即变为微博链接。
- 真实采集一次微博热搜：`fetched=30, inserted=10, duplicated=20, failed=0`。
- 库内微博文档 40 条：百度链接 0 条，`m.weibo.cn` 链接 40 条。
- 前端 `/collect` 列表中的链接 href 均为 `m.weibo.cn`；点击后落地页标题为词条本身，正文为相关微博，无登录墙。

## 截图登记（`screenshots/`）

| 文件 | 说明 |
| --- | --- |
| `collect-weibo-links.png` | 修复后采集页列表，微博条目的 href 已指向微博 |
| `weibo-target-page.png` | 点击列表第一条后落地的微博移动版页面（免登录可看） |
| `weibo-m-weibo.png` | 早期验证：裸词条搜索页可正常显示 |
| `weibo-m-topic.png` | 早期验证：带 # 的话题页可显示阅读量/讨论量 |
| `weibo-s-top.png` | 对照：PC 热搜榜可看，但词条搜索仍要求登录 |

所有截图仅包含公开热搜内容，不含账号、Cookie 或密钥。