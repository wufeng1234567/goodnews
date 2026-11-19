# AI 交互摘要（2026-11-17，phase-38）

## 实现

### 服务层 `services/wiki/service.ts`

- 维基百科：MediaWiki API（`action=query&prop=extracts&exintro=1&explaintext=1`），中文词条走 zh，纯英文词条走 en。
- 百度百科：抓 `https://baike.baidu.com/item/{keyword}`，用已安装的 `linkedom` 解析 `.lemma-summary / .J-summary` 与 `h1`。
- 两路并行，各自独立超时 10s，各自返回 `ok / empty / failed / timeout`。

### 数据清洗 `cleanWikiText`

去 script/style/sup、去 `[1]` 引用与 `[编辑]`、去「以上内容由…提供」与「百度百科内容由网友共同编辑」、解码 `&nbsp;`/`&ensp;`/`&amp;` 及十进制/十六进制数字实体、压缩空白、默认 800 字截断。

### 直连失败的降级

真实抓取发现：当前网络维基百科超时、百度百科 403。因此加了一层降级——用现有检索链执行 `site:baike.baidu.com 关键词` / `site:zh.wikipedia.org 关键词`，取标题与摘要，并把 message 标为「直连受限，已通过搜索结果获取…摘要」，不伪装成直连抓取。

### 工具与前端

- `fetch_wiki` 工具：`keyword` 必填，`sources` 可选（wikipedia / baidu），返回 `wiki_card` block。
- 前端拆出 `WikiCard.vue`：标题「百科词条」、副标题「N 条可用」、每条显示标题、来源标签、摘要、原文链接，并固定提示「百科内容由网友共同编辑，仅作背景参考，不作为一手来源」。
- `agent.ts` 工具选择增加：概念/人物/机构背景可调 `fetch_wiki`，百科只作背景、不是一手来源。

## 真实结果

```
wikipedia: timeout  「维基百科请求超时（部分网络环境不可达）」
baidu:     ok       「直连受限，已通过搜索结果获取百度百科摘要」
                    摘要：咖啡（Coffee）是以咖啡属植物成熟种子（咖啡豆）为原料，经烘焙、研磨、萃取等工艺制成的饮品…
```

## 验证

- 新增 9 条测试（清洗 4 条、抓取 4 条、工具注册 1 条）。
- 全量 23 文件 / 166 用例通过，typecheck / lint / build 全绿。