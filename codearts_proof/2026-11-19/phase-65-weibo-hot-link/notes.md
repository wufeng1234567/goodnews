# 代码改动记录

## 新增文件

### `apps/server/src/services/ingest/weibo.ts`

```ts
const WEIBO_SEARCH_PREFIX = 'https://m.weibo.cn/search?containerid=100103type%3D1%26q%3D'

export function weiboSearchUrl(word: string): string {
  return `${WEIBO_SEARCH_PREFIX}${encodeURIComponent(word.trim())}`
}
```

采集与历史数据回填共用，避免两处规则不一致导致同一词条被判成两条。

## 修改文件

### `apps/server/src/services/ingest/sources.ts`

- 引入 `weiboSearchUrl`。
- `parseWeiboHot` 的 url 从百度搜索改为 `weiboSearchUrl(title)`。
- 正文说明改为「微博热搜词条 · 微博站内搜索结果」。
- 删除「站内搜索需要登录，改用百度」的旧注释并更新。

### `apps/server/src/infra/db/migrations.ts`

- `Migration` 类型新增 `run?: (db: Db) => void`，支持 SQL 无法完成的数据迁移（sha256 重算）。
- 新增 version 12 `rebuild_weibo_hot_links`：
  - 查询 `platform = 'weibo'` 且 `url LIKE 'https://www.baidu.com/s?wd=%'` 的历史行；
  - 用 `normalizeUrl(weiboSearchUrl(title))` 重建 url，`hashUrl` 重算；
  - 若目标 hash 已被其它行占用，删除当前行，避免 `idx_documents_url_hash` 唯一索引冲突。

### `apps/server/src/infra/db/migrate.ts`

- 在 `db.exec(migration.sql)` 之后调用 `migration.run?.(db)`，仍包在同一事务中，失败会整体回滚。

### `apps/server/tests/ingest.test.ts`

- 更新 `parseWeiboHot` 断言：链接必须是 `m.weibo.cn/search`，且不含 `baidu.com`。
- 新增 `weibo hot link migration` 用例：
  1. 迁移到 version 11；
  2. 插入一条百度链接的微博文档；
  3. 执行默认迁移（只剩 12），断言返回 `[12]`；
  4. 断言 url 已变为微博链接、hash 与 url 对应；
  5. stub 微博接口返回同名词条，调用 `collectSource('src-weibo-hot')`；
  6. 断言 `inserted=0`、`duplicated=1`、文档仍只有 1 条。

## 关键判断

1. **为什么不用 `s.weibo.com`**：真实浏览器实测会被重定向到 `passport.weibo.com/sso/signin`，无法满足「点开就能看」。`m.weibo.cn` 免登录且桌面浏览器可正常显示。
2. **为什么不用 `word_scheme` 带 # 的话题页**：部分热搜条目的 `word_scheme` 不带 #（如「中国男篮世预赛14人名单」），且历史文档没有保存 `word_scheme`。统一用裸词条搜索，保证「迁移回填」与「新采集」生成完全相同的链接和 hash。
3. **为什么不直接删除旧数据**：删除会让列表突然少 30 条；回填可以在不重新采集的情况下立即修复用户已看到的旧条目。

## 踩坑

1. `migrations.ts` 原本只支持纯 SQL，无法计算 sha256，因此先扩展 `run` 钩子，再写数据迁移。
2. 回填时如果直接 `UPDATE url_hash`，可能撞上唯一索引；实现里先查目标 hash，冲突则删除当前重复行。
3. 测试文件位于 `apps/server/tests`，而 vitest 根配置的 include 是 `apps/**/tests/**`，必须在仓库根执行 `pnpm vitest run apps/server/tests/ingest.test.ts`，在 `apps/server` 目录下执行会报「No test files found」。