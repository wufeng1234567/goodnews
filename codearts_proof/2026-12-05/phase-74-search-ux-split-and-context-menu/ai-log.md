# AI 交互摘要（Phase 74：骨架屏等待体验、空格切词精准搜、高信噪比清单与历史右键菜单）

## 1. 用户反馈的 4 项问题拆解

1. **切换进行中通道「X 推文」整片空白等待**：抓取期间其他通道（GitHub/HN）先行返回，`displayItems.length === 0` 但当前切到的 `channelFilter`（如 `x`）仍在抓源，界面既无骨架屏也无加载提示，极易误判为卡死；同时将用户的等待/骨架屏规范沉淀至 `myvibe`（`prefs/async-loading-skeleton-ux` 与 `rule-b0bb41cb`）。
2. **空格分隔关键词精确切割与去噪**：例如搜索 `gemini 免费` 时，此前规划器自动追加「海外 / 最新 / 动态」占位词、GitHub 按总 Star 排序返出 `prompts.chat`/`langchain` 等不相关高星库、HN 未限近期时间窗返出 2024 旧帖。
3. **提炼清单冗余杂乱**：此前最多输出 8 条、单条综述过长、常混入无关旧讨论且只显示匿名「来源1…来源8」。
4. **复用会话列表右键气泡框至全网搜历史记录**：方便用户随时右键复制记录 ID 发给助手排查该次搜索的检索词、抓取内容与清单匹配度，或右键确认删除记录。

## 2. 解决方案

- **`myvibe` 知识库与画像同步**：新建 `prefs/async-loading-skeleton-ux` 规范并更新 `rule-b0bb41cb`，明确流式/异步切换进行中通道必须即刻显示等高骨架屏与实时进度。
- **关键词切词与权重排序**：在 `planner.ts`、`channels.ts` 与 `service.ts` 新增 `splitSearchKeywords`（按空格、顿号、逗号、`+`、`/` 切分）、双语同义词扩展 `expandTokenSynonyms`；彻底移除泛词充数；GitHub 切回相关度排序（单字时仅匹配 `name,description,topics`）；HN 限定近 180 天；`dedupeAndSort` 对命中全部切分关键词的条目重加权并过滤零命中噪声。
- **提炼清单重塑**：在 `synthesizer.ts` 收紧 Prompt 为「1~2 句 <=90 字综述 + 3~5 条高信噪比核心要点」，限制每条最多 3 个具名来源（`X @作者` / `财联社` / `HN 讨论` / 仓库名），控制 GitHub/HN 在全网采样中的占比。
- **前端骨架屏 + 通用右键组件**：抽离通用 `ContextMenu.vue`，先重构 `SessionList.vue` 复用，再接入 `KeywordSearchPanel.vue` 历史列表（支持右键与悬停 `⋯` 唤起「复制记录 ID」「删除记录」）；在 `useKeywordSearch.ts` 追踪 `runningChannels` 与 `loadingHistoryDetail`，实现切入抓取中通道即现 5 行脉冲骨架屏。
