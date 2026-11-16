# Phase 11 AI 交互记录

时间：2026-11-17

## 关键设计决策

1. **不做类型路由**
   - 问题类型只写入 `entityProfile.questionType` 与顶部 `understanding`，不参与开关检索域。
   - 检索词由问题类型调整（例如“说过吗”附加“原话/视频/文字稿”），域仍然全开。

2. **实体属性**
   - `language`：中文字符 + 拉丁词共同判断 zh / en / mixed。
   - `region`：中国机构/地名 vs 外国实体/通讯社关键词。
   - `questionType`：中英文正则（statement / verification / timeline / price / other）。
   - `timeHint`、`speechType`、`occasion`：时间、言论类型、场合线索。
   - `englishQuery`：优先使用英文实体与原词，否则按“特朗普/乌克兰”等关键词生成。

3. **多域并行**
   - 7 个域固定并行，每个域独立超时（国内 12–15 秒，英文 12 秒），失败重试一次。
   - 有 DeepSeek 官方 Key 时全部走 `/v1/tools/search`；无 Key 时只跑 gov_cn / bing_zh，其余域标 `skipped` 并写明原因。
   - 域状态写入 `domains`，失败/空结果写入 `uncoveredDomains`。

4. **观点卡片**
   - 每条来源交给 LLM 生成“谁说了什么”摘要与 relation；失败时用来源名+标题兜底。
   - 来源身份按域名二次判定：`gov.cn` → 一手文件；人民网/新华网 → 一般媒体；Reuters/AP → 国际通讯社；事实核查域名 → 事实核查机构；YouTube → 个人观点。
   - 支持/反驳同时存在时生成 `contradictions`，前端两栏并列，不做裁决。

5. **反馈**
   - `diagnosis_feedback` 新增 `point_id`，观点卡片可单独“确认/误报”，为后续排序权重留数据。

## 取舍

- 不引入第三方搜索 SDK，继续复用 DeepSeek 官方 Search/Fetch。
- 不把问题类型用于条件分支，避免“类型判错 → 路径被关掉”。
- 矛盾分栏只在 supports/refutes 同时存在时出现，避免把普通语境硬拆成对立。