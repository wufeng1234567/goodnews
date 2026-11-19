# 验证记录（2026-11-19，phase-63）

## 1. 源注册（真实接口）

```
GET /api/v1/sources
36氪     enabled=false  lastStatus=failed  lastError="该源没有返回条目"
IT之家   enabled=true   lastStatus=ok
少数派   enabled=true   lastStatus=null
微博热搜 enabled=true   lastStatus=null
```

## 2. 三源首次采集

```
POST /sources/src-ithome/collect
{"sourceName":"IT之家","fetched":30,"inserted":30,"duplicated":0,"failed":0}

POST /sources/src-sspai/collect
{"sourceName":"少数派","fetched":10,"inserted":10,"duplicated":0,"failed":0}

POST /sources/src-weibo-hot/collect
{"sourceName":"微博热搜","fetched":30,"inserted":30,"duplicated":0,"failed":0}
```

## 3. 重复采集（去重）

```
POST /sources/src-ithome/collect
{"fetched":30,"inserted":0,"duplicated":30,"failed":0}
```

## 4. 批量采集（第二次全量）

```
POST /sources/collect-all
[
 {"sourceName":"IT之家","fetched":30,"inserted":0,"duplicated":30},
 {"sourceName":"少数派","fetched":10,"inserted":0,"duplicated":10},
 {"sourceName":"微博热搜","fetched":30,"inserted":2,"duplicated":28}
]
```

热搜榜有 2 条新词，新增 2 条，其余 28 条判重。

## 5. 关键词检索

```
GET /api/v1/documents?keyword=AI&limit=2

- 基金公司上报全部产品AI敞口系谣言 | 基金公司上报全部产品AI敞口系谣言 · 热度 366364
- 华为 Pura X View 阔直板手机获 HarmonyOS 7.0.0.115 升级，桌面 AI 快捷栏如约而至
  | IT之家 11 月 19 日消息，华为 Pura X View 阔直板手机今日开启了鸿蒙 HarmonyOS 7.0.0
```

正文已无 HTML 标签。

## 6. 前端页面

```
sources: 36氪（已停用）/ IT之家（已启用）/ 少数派（已启用）/ 微博热搜（已启用）
docs: 中俄美元首和平宣言 / 特朗普登上空军一号挥手告别 / 一图读懂深圳倡议 / ...
```

截图：`screenshots/collect-sources.png`（992×720，裁剪到多源采集面板）。

## 7. 单元测试

```
$ pnpm exec vitest run apps/server/tests/ingest.test.ts
✓ apps/server/tests/ingest.test.ts (7 tests)

$ pnpm exec vitest run
Test Files  36 passed (36)
     Tests  259 passed (259)
```

## 8. 类型检查 / Lint / 构建

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)

$ pnpm build
apps/web build: ✓ built in 3.07s
apps/web build: Done
```

## 9. 36氪探测与替代

```
36kr.com/feed             -> 200 text/html 25361
36kr.com/feed-newsflash   -> 200 text/html 25361
36kr.com/feed-article     -> 200 text/html 25361
36kr.com/rss              -> 200 text/html 25361
36kr.com/rss/newsflash    -> 200 text/html 25361
36kr.com/feeds/all        -> 200 text/html 25361
m.36kr.com/feed           -> 301
gateway/newsflash/flow    -> {"code":1,"msg":"请求分页回调值不能为空"}
rsshub.app/36kr/newsflashes -> 000（不可达）
```

所有官方 RSS 路径都返回同一个前端 HTML，判断为需要浏览器上下文/签名，保留停用记录。

新增 Solidot 作为同定位科技源：

```
POST /sources/src-solidot/collect
{"sourceName":"Solidot","fetched":20,"inserted":20,"duplicated":0,"failed":0}
```

## 10. 去重状态与结果表格

迁移 v9 增加 `documents.last_status` / `last_seen_at`。

重复采集 Solidot：

```
{"fetched":20,"inserted":1,"duplicated":19,"failed":0}
```

按来源抽查：

```
new       | 全球专利申请量创新高
duplicate | 黄仁勋的下台可能削弱开放权重模型让闭源模型受益
duplicate | 微软官方 agent-framework 软件包被黑客劫持安装恶意程序
```

页面表头：

```
["标题","来源","发布时间","去重状态"]
```

截图：`screenshots/collect-sources.png`（992×640）。

## 11. 中文关键词检索（真实 HTTP）

```
GET /api/v1/documents?keyword=华为&limit=3

count 2
- 华为 Pura X View 阔直板手机获 HarmonyOS 7.0.0.115 升级，桌面 AI 快捷栏如约而至 | new | ithome
- 华为鸿蒙星河互联官宣支持流转 iPhone 来电，当前适配 Mate 90 系列、XT 2 非凡大师机型 | new | ithome
```

## 12. 未完成（后续阶段）

- 内容级近似去重（SimHash）；
- 来源分级与转载链；
- 事件聚合与时间线；
- 定时采集；
- 36氪若恢复可解析 feed，可再作为新源加入。

## 13. 移除失效源（最终状态）

迁移 v10 删除 `src-36kr` 失败记录，`SEED_SOURCES` 不再包含 36氪。

```
GET /api/v1/sources
sources 4
src-ithome     IT之家    enabled true status ok
src-solidot    Solidot   enabled true status ok
src-sspai      少数派    enabled true status ok
src-weibo-hot  微博热搜  enabled true status ok
```
## 14. 第二轮体验修复

### 微博链接

```
重新采集：{"fetched":30,"inserted":30,"failed":0}

中俄美元首和平宣言 | https://www.baidu.com/s?wd=%E4%B8%AD%E4%BF%84...
  content: 中俄美元首和平宣言 · 热度 1144729 · 微博热搜词条，微博站内查看需登录；此处链接为百度搜索结果
```

迁移 v11 清理了旧的 `s.weibo.com` 链接文档。

### 平台筛选

```
GET /documents?platform=solidot&limit=3
count 3
- solidot | 全球专利申请量创新高
- solidot | 黄仁勋的下台可能削弱开放权重模型让闭源模型受益
- solidot | 微软官方 agent-framework 软件包被黑客劫持…
```

### 多词模糊搜索

```
GET /documents?keyword=华为 鸿蒙&limit=5
count 3
- 华为官宣鸿蒙智行问界新 M8…
- 华为 Pura X View 阔直板手机获 HarmonyOS…
- 华为鸿蒙星河互联官宣支持流转 iPhone 来电…
```

### 页面

```
平台下拉：["全部平台","IT之家","Solidot","少数派","微博热搜"]
表头：["标题","来源","发布时间","去重状态","操作"]
行内按钮：["分析"]
```

截图：`screenshots/collect-sources.png`（992×640）。

### 校验

```
vitest 259 passed
lint 0 error
build ✓ built
```