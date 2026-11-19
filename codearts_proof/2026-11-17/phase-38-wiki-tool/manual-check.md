# 验证记录（2026-11-17，phase-38）

## 1. 单元测试

```
$ pnpm exec vitest run apps/server/tests/wiki.test.ts --reporter=verbose
 ✓ cleanWikiText > strips markup, references and site notices
 ✓ cleanWikiText > decodes common html entities and collapses whitespace
 ✓ cleanWikiText > truncates long text with an ellipsis
 ✓ cleanWikiText > returns empty string for empty input
 ✓ fetchWiki > parses wikipedia and baidu entries
 ✓ fetchWiki > marks a blocked source as failed without breaking the other
 ✓ fetchWiki > reports empty when a page has no summary
 ✓ fetchWiki > falls back to the search chain when direct fetch is blocked
 ✓ fetch_wiki tool > is registered with a keyword schema

 Test Files  1 passed (1)
      Tests  9 passed (9)
```

## 2. 真实抓取（临时脚本，跑完已删除）

```
[wiki] [
  {
    "source": "wikipedia",
    "status": "timeout",
    "title": "咖啡",
    "summary": "",
    "message": "维基百科请求超时（部分网络环境不可达）"
  },
  {
    "source": "baidu",
    "status": "ok",
    "title": "咖啡 （以烘焙研磨后的 咖啡 豆制成的饮品）",
    "summary": "2026年2月6日 · 咖啡（Coffee）是以咖啡属植物成熟种子（咖啡豆）为原料，经烘焙、研磨、萃取等工艺制成的饮品，为全球三大饮 …",
    "message": "直连受限，已通过搜索结果获取百度百科摘要"
  }
]
```

结论：

- 百度百科可用（搜索降级路径），摘要已清洗、无 HTML、无 `&ensp;` 残留；
- 维基百科当前网络不可达，如实返回超时，不伪装成功。

## 3. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  23 passed (23)
      Tests  166 passed (166)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.37s
apps/web build: Done
exit=0
```

## 4. 人工确认项

- 聊天里发「介绍一下咖啡」，应出现「百科词条」卡片，包含百度百科条目与原文链接；
- 卡片顶部应有「百科内容由网友共同编辑，仅作背景参考，不作为一手来源」；
- 维基条目会显示「维基百科请求超时（部分网络环境不可达）」。

## 5. 变更清单

```
M  apps/server/src/agent/{tools,events}.ts
M  apps/server/src/services/llm/prompts/agent.ts
M  apps/web/src/types/agent.ts
M  apps/web/src/views/chat/components/BlockRenderer.vue
M  apps/server/tests/__snapshots__/prompts.test.ts.snap
?? apps/server/src/services/wiki/service.ts
?? apps/server/tests/wiki.test.ts
?? apps/web/src/views/chat/components/WikiCard.vue
?? codearts_proof/2026-11-17/phase-38-wiki-tool/
```

未提交 commit。