# 实现记录（2026-11-17，phase-38）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `services/wiki/service.ts` | 新增：维基 API、百度 HTML 解析、清洗函数、搜索降级 |
| `agent/tools.ts` | `ToolName` 加 `fetch_wiki`，新增 schema 与工具实现 |
| `agent/events.ts` | `UI_BLOCK_TYPES` 加 `wiki_card` |
| `agent/prompts/agent.ts` | 工具选择增加 `fetch_wiki` 与「百科非一手来源」约束 |
| `apps/web/src/types/agent.ts` | `UiBlockType` 加 `wiki_card` |
| `apps/web/src/views/chat/components/WikiCard.vue` | 新增百科卡片组件 |
| `apps/web/src/views/chat/components/BlockRenderer.vue` | 接入 `WikiCard`，删除内联 wiki 模板与样式 |
| `tests/wiki.test.ts` | 9 条测试 |

## 二、数据清洗规则

| 噪音 | 处理 |
|---|---|
| `<script>` / `<style>` / `<sup>` | 整段移除 |
| 其余 HTML 标签 | 替换为空格 |
| `[1]` `[编辑]` | 移除 |
| 「以上内容由…提供」「百度百科内容由网友共同编辑」 | 移除 |
| `&nbsp;` `&ensp;` `&emsp;` `&thinsp;` | 空格 |
| `&amp;` `&lt;` `&gt;` `&quot;` `&#39;` | 对应字符 |
| `&#123;` `&#x1F;` | `String.fromCharCode` 解码 |
| 连续空白/空行 | 压缩 |
| 超长正文 | 800 字截断并加省略号 |

## 三、为什么保留「直连 + 搜索降级」双路径

- 直连能拿到完整词条摘要，质量最高；
- 但维基在部分网络不可达、百度对非浏览器请求返回 403，单靠直连等于不可用；
- 搜索降级至少能拿到标题与首段摘要，并在 message 里如实标注来源方式，用户能判断可信度。

## 四、为什么百科标注「不是一手来源」

产品原则是官方一手文件优先。百科由网友共同编辑，只能作为概念背景，不能进证据链。卡片与提示词都明确这一点，避免模型把百科当权威引用。

## 五、坑

1. **百度百科 403**：桌面 UA + Referer 无效，换移动端 UA 仍 403，最终用搜索降级解决。
2. **维基不可达**：直接超时，搜索 `site:zh.wikipedia.org` 也拿不到，只能如实返回 timeout。
3. **测试 `Response` 类型冲突**：全局 `Response`（undici-types）与 undici 包的 `Response` 不兼容，改为从 `undici` 导入 `Response`，并用 `importOriginal` 保留真实导出。
4. **BlockRenderer 超 700 行**：新增百科卡片后触发 `max-lines`，把 wiki 部分拆成独立 `WikiCard.vue`，行数降到 634。
5. **降级会消费 mock**：切到搜索降级后，原「单源失败」测试会触发 `searchWeb`，必须 mock 检索模块，否则 mock 队列错位。

## 六、已知限制

- 维基百科在当前网络不可用，需要代理；不可用时返回 timeout 而不是假装成功。
- 百度百科摘要来自搜索结果时，长度受搜索 snippet 限制，通常 60–120 字。
- 暂无多语言词条选择（中文词条走 zh，纯英文走 en），混合语言按中文处理。