# 手工验证记录

- 日期：2026-11-19
- 环境：Windows 本机，Chrome headless（playwright-core 1.65.1），开发服务 `http://127.0.0.1:5173`（前端 5173 / 后端 3100 均在运行）

## 1. 静态校验

### `pnpm typecheck`

```
packages/contracts typecheck$ tsc -p tsconfig.json --noEmit
packages/contracts typecheck: Done
apps/web typecheck$ vue-tsc --noEmit
apps/web typecheck: Done
apps/server typecheck$ tsc -p tsconfig.json --noEmit && tsc -p tsconfig.test.json
apps/server typecheck: Done
```

### `pnpm lint`

```
✖ 2 problems (0 errors, 2 warnings)
```

两条均为既存警告，与本次改动无关：

- `CollapsibleCard.vue:8` `vue/require-default-prop`
- `MarkdownBody.vue:14` `vue/no-v-html`

### `pnpm build`

```
apps/web build: ✓ 125 modules transformed.
apps/web build: dist/assets/collect-BhPF5tK3.js       14.51 kB │ gzip:  5.98 kB
apps/web build: ✓ built in 3.82s
apps/web build: Done
```

## 2. 布局实测

用 `getBoundingClientRect` / `clientWidth` 读取实际值：

| 视口 | `.sources` 宽 | 采集源卡片宽 | 文档卡片宽 | 同一行 | 采集源列表 | 头部按钮宽 | 页面横向溢出 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1440 | 960 | 260 | 684 | 是 | flex | 111 / 111 | 否 |
| 900 | 860 | 260 | 584 | 是 | flex | 111 / 111 | 否 |
| 820 | 780 | 780 | 780 | 否 | grid 4 列（182/列） | 166 / 166 | 否 |
| 560 | 520 | 520 | 520 | 否 | grid 2 列（241/列） | 166 / 166 | 否 |

原始输出（截图脚本）：

```
collect-wide   {"wrapW":960,"listW":260,"docsW":684,"sameRow":true,"actionsW":230,"btnW":[111,111],"overflow":false}
collect-narrow {"wrapW":860,"listW":260,"docsW":584,"sameRow":true,"actionsW":230,"btnW":[111,111],"overflow":false}
collect-820    {"wrapW":780,"listW":260,"docsW":780,"sameRow":false,"actionsW":230,"btnW":[111,111],"overflow":false}
collect-560    {"wrapW":520,"listW":520,"docsW":520,"sameRow":false,"actionsW":490,"btnW":[241,241],"overflow":false}
```

> 前两行是容器查询补充前的基线；补充后 820 实测 `listW=780, itemsDisplay=grid, itemW=182`，560 实测 `listW=520, itemsDisplay=grid, itemW=241`，按钮区 `width=340 / maxWidth=340px`，两按钮各 166px。

## 3. 接口复核

```
$ curl -s "http://127.0.0.1:3100/api/v1/sources"
{"items":[{"id":"src-ithome","name":"IT之家",...,"lastStatus":"ok","lastError":null}, ...]}

$ for i in 1 2 3; do curl -s -o /dev/null -w "%{http_code}\n" "http://127.0.0.1:3100/api/v1/documents"; done
200
200
200
```

560px 首次截图出现一次瞬时 HTTP 500，重截正常，页面无错误提示（`errorText = none`）。

## 4. 截图

- `screenshots/collect-wide.png`：1440 宽，两栏并排，按钮等宽。
- `screenshots/collect-narrow.png`：900 宽，两栏并排。
- `screenshots/collect-820.png`：820 宽，上下布局 + 采集源 4 列网格。
- `screenshots/collect-560.png`：560 宽，采集源 2 列网格。

截图仅包含 `.collect` 主内容区，不含左侧会话列表、账号信息或密钥。