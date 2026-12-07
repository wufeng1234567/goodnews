# Phase 96 - 代码修改与排错笔记

## 变更文件

1. `d:\goodnews\goodnews_ts\apps\server\src\services\search\service.ts`
   - 在每条通道任务内引入 `settled` 布尔锁与 `recordChannel(stat, items)`，所有正常分支与 35s 超时 `catch` 分支均通过 `recordChannel` 写入一次，彻底消除同一通道出现两条 `channelStats` 记录的竞态 Bug。
2. `d:\goodnews\goodnews_ts\apps\server\src\services\inspect\service.ts`
   - 新增 `extractGithubRepoFromUrl(rawUrl)` 与 `isInspectNoteRelevant(text, coreQuery, githubRepo)`。
   - `extractInspectQuery(title, pageTitle, targetUrl?)` 对 GitHub 仓库优先提取 `repo`（短名则用 `owner/repo`）。
   - `gatherCommunitySignals` 在 `addNote` 中强制执行 `isInspectNoteRelevant` 过滤；对 GitHub 链接优先汇总 Reddit / HN，中文检索词改为 `"${githubRepo.repo}" 实测 避坑`，并将 `modelConfig` 透传给 `searchReddit`。
3. `d:\goodnews\goodnews_ts\apps\server\tests\inspect.test.ts`
   - 补充 GitHub 仓库名提取与无关中文下载页噪声过滤单元测试。
