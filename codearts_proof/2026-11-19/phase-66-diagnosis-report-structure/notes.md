# 代码改动记录

## 新增

### `apps/web/src/views/diagnose/conclusion.ts`

纯函数 `buildDiagnosisConclusion(card)`，无副作用、无新依赖，输入 `DiagnosisCard`，输出：

```ts
{
  verdict: string
  confirmed: string[]
  unconfirmed: string[]
  next: Array<{ label: string; url: string }>
  fullText: string
}
```

判定顺序：

1. 无材料 → 「暂时无法形成结论」。
2. 有并列/相反说法（`contradictions` 非空，或 supports 与 refutes 同时存在）→ 不裁决。
3. 有官方/一手来源且 supports > 0 → 可对照原文核对。
4. 有官方/一手来源但无支持 → 需按原文核对具体表述。
5. 只有媒体来源且 supports > 0 → 尚未找到官方原文，需人工确认。
6. 其余（只有背景材料）→ 明确说明「都属于背景信息」。

### `apps/web/src/views/diagnose/components/DiagnosisConclusion.vue`

正式结尾区块：结论句 + 双栏「目前能确认 / 还不能确认」+「建议下一步」外链 + 免责声明 + 「复制全文」。

## 修改

### `apps/web/src/views/diagnose/index.vue`

- 删除顶部来源徽标列表与「未覆盖」长句，改为一行覆盖统计（`okDomainCount`）。
- 删除「未找到的部分」「自查清单」两块，内容并入结论区。
- 新增 `<DiagnosisConclusion :card="card" />`。
- 复核与搜索过程收进 `.appendix`「复核与检索明细」。
- 删除不再使用的 `DOMAIN_STATUS_LABELS`、`nextStepsText` 与相关样式（`.domains`、`.domain`、`.uncovered`、`.steps`、`.links`、`.block__head`）。

### `apps/web/src/views/diagnose/components/PointCard.vue`

- 新增 `visibleExcerpt`：按行剔除纯平台导航（微博/微信/抖音/快手/哔哩哔哩/小红书），剔除后为空或与摘要相同则不渲染。
- 「陈述 #N」→「说法 #N」；「自查」→「搜一搜」。

### `apps/web/src/views/diagnose/components/PointList.vue`

- 标题「要点卡片」→「核对到的材料」。
- 「查看更多」按钮改为可切换，展开后显示「收起」。

### `apps/web/src/views/diagnose/components/DiagnosisReviewPanel.vue`

- 标题「复核」→「专家复核」。
- `default-open` 从 `true` 改为 `false`，避免一进页面就铺开 16 条提示。

### `apps/web/tests/diagnosisConclusion.test.ts`

新增 6 个用例：媒体来源需人工确认、官方来源支持、矛盾并列、只有背景材料、无材料、阻断提示与免责声明进入可复制文本。

## 关键判断

1. **不新增后端字段**：`headline`、`notFound`、`uncoveredDomains`、`nextSteps`、`reviews` 已足够生成收尾结论；新增 LLM 结论字段会扩大范围、增加不确定性，也无法修复历史卡片。
2. **在展示层清洗 excerpt**：历史卡片存的是 `card_json`，重跑服务端清洗不会更新旧卡；前端过滤能立即覆盖已有记录，且规则只针对「整行等于平台名」的情况，不会误删正文里正常提到微博的句子。
3. **复核默认收起**：结论区只保留阻断计数，详情留在折叠面板，避免 16 条提示压过主结论。

## 踩坑

1. 最初把「微博/微信/抖音…」当成一个未实现的分享组件，grep 全仓无结果；查接口数据后确认它来自 `point.excerpt`，是抓取正文的噪声，不是 UI。
2. Playwright 对超出视口的长元素做 `locator.screenshot()` 时，遇到 sticky 头部会出现下半部分空白（`after-card` 曾经如此）；改用滚动后的视口截图 `after-bottom.png` 复核，并用 `getBoundingClientRect` 确认结论区实际位置为 1411–1817、附录 1841–2054，布局正常。
3. `pnpm vitest run apps/web/tests/...` 必须在仓库根执行，vitest 配置的 include 是 `apps/**/tests/**`。