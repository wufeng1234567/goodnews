# AI 交互摘要（Phase 72：未覆盖来源名称中文化）

- 用户截图中「缺口与注意」展示了 `1 类来源未覆盖：Reuters。`，影响阅读体验。
- 定位到两处原因：
  1. 后端来源域配置与来源识别规则（`domains.ts`、`search.ts`、`points.ts`）仍保留 `Reuters` / `AP` / `AP News` / `BBC` / `The Guardian` 英文标识，并在生成报告时直接写入历史记录；
  2. 前端结论归纳函数 `buildDiagnosisConclusion`（`conclusion.ts`）直接原样拼接历史库中已存入的 `uncoveredDomains` 名称。
- 采用前后端双层修复：后端统一使用中文名称（`路透社`、`美联社`、`BBC 新闻`、`卫报`、`路透社搜索`），前端对已落库的英文名称做向后兼容映射，确保新生成与历史报告刷新后都能直接显示「1 类来源未覆盖：路透社。」。
