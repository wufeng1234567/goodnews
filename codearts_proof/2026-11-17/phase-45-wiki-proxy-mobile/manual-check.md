# 验证记录（2026-11-17，phase-45）

## 1. VPN 环境实测（临时脚本，跑完已删除）

```
[咖啡]
wikipedia: ok  title=咖啡  summary=咖啡（英語：coffee）是…
baidu:     ok  title=咖啡  summary=咖啡（Coffee）是以咖啡属植物成熟种子…

[人工智能]
wikipedia: ok  title=人工智能  summary=人工智能（英語：artificial intelligence，缩写为AI）…
baidu:     ok  title=人工智能  summary=人工智能（Artificial Intelligence，缩写AI）是研究、开发…
```

两个关键词、两个来源全部 `status: ok`，且不再走搜索降级（`message: null`）。

## 2. 端点探测

```
baike.baidu.com/item/咖啡          → 403
baike.baidu.com/search/word?word=  → 403
wapbaike.baidu.com/item/咖啡       → 200 (369409 bytes)
```

## 3. 单元测试

```
$ pnpm exec vitest run apps/server/tests/wiki.test.ts --reporter=verbose
 ✓ cleanWikiText > strips markup, references and site notices
 ✓ cleanWikiText > decodes common html entities and collapses whitespace
 ✓ cleanWikiText > truncates long text with an ellipsis
 ✓ cleanWikiText > strips baike reference numbers after punctuation
 ✓ cleanWikiText > returns empty string for empty input
 ✓ fetchWiki > parses wikipedia and baidu entries
 ✓ fetchWiki > marks a blocked source as failed without breaking the other
 ✓ fetchWiki > reports empty when a page has no summary
 ✓ fetchWiki > parses the mobile baike layout and strips pinyin
 ✓ fetchWiki > falls back to the search chain when direct fetch is blocked
 ✓ fetch_wiki tool > is registered with a keyword schema

 Test Files  1 passed (1)
      Tests  11 passed (11)
```

## 4. 四条命令

```
$ pnpm typecheck
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
exit=0

$ pnpm exec vitest run --reporter=dot
 Test Files  25 passed (25)
      Tests  176 passed (176)
exit=0

$ pnpm lint
✖ 2 problems (0 errors, 2 warnings)
exit=0

$ pnpm build
apps/web build: ✓ built in 2.20s
apps/web build: Done
exit=0
```

## 5. 需要人工确认

- 聊天里问「介绍一下咖啡」，百科卡片应同时出现维基百科与百度百科，且状态为可用；
- 百度标题不应带 `[kā fēi]` 这类拼音；
- 摘要中不应出现 `。55全球` 这类引用编号；
- 关闭 VPN 后，维基会显示超时，百度仍可用。

## 6. 变更清单

```
M  apps/server/src/services/wiki/service.ts
M  apps/server/tests/wiki.test.ts
?? codearts_proof/2026-11-17/phase-45-wiki-proxy-mobile/
```

未提交 commit。