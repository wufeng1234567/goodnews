# Phase 105 验证命令与真实输出摘要

## 1. 行数与静态门禁

- **源文件行数审计**（全部修改/新增非测试 `.ts` / `.vue`）：最高 572 行（`resources.ts`），其余均 <= 568 行，全部低于 ESLint 700 行上限。
- `pnpm build`（`@goodnews/contracts` + `apps/server` + `apps/mcp` + `apps/web` `vite build` 253 modules）：**exit 0**
- `pnpm typecheck`（`contracts` + root `tsconfig.node.json` + `server` + `server tsconfig.test.json` + `mcp` + `web vue-tsc`）：**exit 0**
- `pnpm lint`（`eslint .`）：**0 errors**（仅既有 `MarkdownBody.vue` 1 warning，**exit 0**）

## 2. 全仓单元测试

- 命令：`pnpm test`（Vitest v2.1.9）
- 结果：**60 passed (60 files) / 462 passed (462 tests), 0 skipped, Duration 22.01s, exit 0**
- 本轮核心新增/扩展测试：
  - `apps/server/tests/ecom-collectors.test.ts`（17 tests passed）
  - `apps/server/tests/video-social-hot-replies.test.ts`（7 tests passed）
  - `apps/server/tests/structured-paste-and-reversal.test.ts`（8 tests passed）
  - `apps/server/tests/platforms.test.ts`（11 tests passed）
  - `apps/server/tests/url.test.ts`（7 tests passed）
  - `apps/mcp/tests/mcp-server.test.ts`（14 tests passed）

## 3. 临时端口 18619 真实端到端烟测

启动隔离临时 `DATA_DIR` 下 `node apps/server/dist/main.js`（`PORT=18619`，测完即停进程并清理临时目录，未触碰 3000 / 18610）：

```text
HEALTH=ok PLATFORMS_COUNT=5 PLATFORMS=bilibili,douyin,xiaohongshu,taobao,jd
AUTH_PLATFORMS=bilibili,douyin,xiaohongshu,taobao,jd,x
BILI totalFetched=63 parent=3 sub=60 req=4 warnings=bilibili_guest_top_preview
TB_DEAD status=422 body=
TB_SAFE totalFetched=0 warnings=taobao_auth_or_paste_required
JD_SAFE totalFetched=0 warnings=jd_auth_or_paste_required
COOLDOWN_AFTER tb_null=True jd_null=True
TB_INSIGHT ok=True raw=4 eff=4 debates=append_reversal parentHot=2 replyHot=2
JD_INSIGHT ok=True raw=3 eff=3 debates=append_reversal parentHot=1 replyHot=2
```
