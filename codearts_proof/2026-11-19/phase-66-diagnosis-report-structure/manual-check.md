# 手工验证记录

- 日期：2026-11-19
- 环境：Windows 本机，Chrome headless（playwright-core 1.65.1），前端 5173 / 后端 3100 运行中
- 验证对象：历史诊断卡 `37d8a71a-f456-4b90-aff9-abefcae1efac`（用户反馈的同一条「中俄美元首和平宣言」）

## 1. 静态校验

### `pnpm typecheck`

```
packages/contracts typecheck: Done
apps/web typecheck: Done
apps/server typecheck: Done
```

### `pnpm lint`

```
✖ 2 problems (0 errors, 2 warnings)
```

两条均为既存警告（`CollapsibleCard.vue` 的 `vue/require-default-prop`、`MarkdownBody.vue` 的 `vue/no-v-html`）。

### `pnpm build`

```
apps/web build: ✓ built in 3.03s
apps/web build: Done
```

### `pnpm test`

```
Test Files  38 passed (38)
     Tests  266 passed (266)
```

新增 `apps/web/tests/diagnosisConclusion.test.ts`：

```
✓ apps/web/tests/diagnosisConclusion.test.ts (6 tests) 8ms
```

## 2. 真实数据核查（同一历史卡）

过滤前 `points[0].excerpt`：

```
"微博\n \n \n 微信\n \n \n 抖音\n \n \n 快手\n \n \n 哔哩哔哩\n \n \n 小红书"
```

渲染后页面：

```
bodyNoise（页面是否仍出现「哔哩哔哩」）= false
point__excerpt 数量 = 3
```

剩余 3 条均为有信息量的正文（联合声明标题、环球时报社评、新华社通稿），纯导航与标题重复项被隐藏。

## 3. 结论区实际输出

```
覆盖率：已检索 6 类来源 · 1 类返回结果 · 整理 6 条材料 · 5 类未覆盖

结论：找到 6 条材料，但都属于背景信息，没有来源直接支持或反驳这条说法，结论需要人工确认。

目前能确认：
- 共整理 6 条公开材料：6 条补充背景。

还不能确认：
- 没有找到相关的视频原话
- 没有找到事实核查网站的相关条目
- 有 1 条属于微博的内部规定，公开检索无法确认，需要你提供正式文件、通知或负责人引用的依据
- 5 类来源未覆盖：Reuters、AP、BBC、YouTube、事实核查机构。
- 没有找到官方原文或一手文件。
- 专家复核提出 4 条严重提示，详见下方「专家复核」。

建议下一步：中国政府网站内搜索、Reuters 搜索
免责声明：以上只整理公开来源与说法，不做真假判断；请打开原文自行确认。
```

## 4. 布局指标

```
cardTop 512.14 / cardHeight 1563.11
conclusionTop 1411.66 / conclusionHeight 405.25
appendixTop 1840.91 / appendixHeight 213.34
pageScrollW 1440 / windowW 1440（无横向溢出）
```

优化前同一卡片高度为 2555.86px，优化后 1563.11px，减少约 39%。

## 5. 交互验证

```
more: before=5, afterExpand=6, expandLabel="收起", afterCollapse=5, collapseLabel="查看更多 1 条"
review: count=1, beforeVisible=false, afterVisible=true, toggleLabel="收起"
```

- 要点列表可展开/收起。
- 专家复核默认折叠，点击标题后展开并显示明细。

## 6. 截图

- `screenshots/before-page.png`：优化前首屏。
- `screenshots/after-page.png`：优化后首屏。
- `screenshots/after-bottom.png`：结论区与折叠的复核/检索明细。
- `screenshots/after-conclusion.png`：结论区特写。
- `screenshots/after-review-open.png`：专家复核展开态。

长元素 `locator.screenshot()` 在 sticky 头部下会出现拼接空白，因此结论区以滚动后的视口截图为准，并辅以上面的 `getBoundingClientRect` 数据。