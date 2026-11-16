# Phase 9 方向映射与技术要点

时间：2026-11-16

## 1. 产品主线

输入：文本 + 图片链接/截图
→ 解析：实体 + 原子陈述
→ 检测器（并行、独立超时、独立降级）：
  - 图片反搜（旧图新用 / 配图误导 / 过时消息）
  - 原始出处检索（官方一手优先，段落摘录）
  - 可选：传播语境轻量抽样（50–200 条，重大争议最多 500–1000）
→ 诊断卡：一句话定性 + 问题标签 + 证据链 + 待核实线索
→ 用户反馈：确认 / 误报

## 2. 数据模型（建议）

- `diagnoses`：输入原文、图片、创建时间、状态
- `entities`：人名/机构/时间/数字/政策名
- `claims`：原子陈述
- `evidence`：来源名、URL、发布时间、摘录段落、关系（支持/反驳/补充）
- `detector_runs`：检测器名、状态、耗时、错误码、降级原因
- `feedback`：标签、确认/误报、备注
- `search_cache`：查询键、结果 JSON、过期时间

## 3. 检测器约束

- 每个检测器独立开关、独立超时、独立降级。
- 一个失败不阻塞主报告；失败要在诊断卡中如实标注。
- 检索结果短时间缓存，同一实体不重复查。
- 官方一手来源优先：gov.cn、部委/机构官网、通讯社、论文库。
- 找不到原文时明确写“未检索到一手来源，需人工确认”，不得推断。

## 4. 现有代码复用点

- `apps/server/src/services/llm/client.ts`：LLM 调用与流式
- `apps/server/src/agent/*`：工具循环、SSE、事件
- `apps/server/src/services/evaluation/*`：六维要素 → 改造为问题标签规则
- `apps/server/src/infra/db/*`：SQLite、迁移、仓储
- `apps/web/src/views/*`：聊天、采集、历史、设置页骨架
- `apps/web/src/styles/tokens.css`：暖纸色 + 砖红

## 5. 需要新增的外部能力

- 图片反搜：SerpAPI Google Lens / Bing Visual Search（需 key）
- 网页检索：SerpAPI / Bing Web Search / 自建 SearXNG
- 页面正文提取：Readability 类库（需确认依赖）

## 6. 建议阶段

- Phase 9：诊断卡数据模型 + 输入解析 + 线性编排 + 一个真实检测器（原始出处检索）
- Phase 10：图片反搜接入 + 证据段落摘录 + 反馈闭环
- Phase 11：传播语境轻量抽样（可选）+ 缓存与降级完善

## 7. 风险

- 没有搜索/反搜 API key 时，只能生成检索链接并标注“需人工确认”，不能承诺自动证据链。
- 图片反搜服务有配额与费用，需要用户确认。
- 一手来源检索需要站点白名单与正文提取，存在反爬与格式差异。
## 8. 后端 MVP 实现（23:40）

新增：

- `packages/contracts/src/diagnosis.ts`：诊断卡、实体、原子陈述、证据、检测器、检索入口类型与中文标签。
- `apps/server/src/infra/db/migrations.ts`：version 3，新增 `diagnoses`、`diagnosis_entities`、`diagnosis_claims`、`diagnosis_evidence`、`diagnosis_detectors`、`diagnosis_feedback`、`search_cache`。
- `apps/server/src/infra/db/repositories/diagnosis-repository.ts`：保存诊断卡与结构化子表、反馈、检索缓存。
- `apps/server/src/services/diagnosis/parser.ts`：LLM 抽取 + 规则兜底（时间、数字、机构、政策、原子陈述）。
- `apps/server/src/services/diagnosis/search.ts`：搜狗 / Bing / DuckDuckGo HTML 解析，相关性过滤、首页过滤、官方来源分级，`buildManualSearchLinks` 兜底。
- `apps/server/src/services/diagnosis/service.ts`：线性编排（解析 → 检索 → 摘录 → 诊断卡），检测器独立超时与降级。
- `apps/server/src/api/routes/diagnoses.ts`：创建、查询、列表、反馈。
- `apps/server/src/services/llm/client.ts`：新增非流式 `complete()`。

检索源演进与结论：

1. DuckDuckGo：当前网络 `fetch failed`，不可用。
2. Bing HTML：可用但无登录时退化为首页/百科，相关性差；`site:` 查询尤其明显。
3. 搜狗 HTML：一次可用且命中 pbc.gov.cn / gov.cn / 人民网，随后返回验证码页，不能作为稳定主源。
4. 360：可用但结果多为跳转链接与文库，结构复杂，暂不接入。
5. 最终策略：自动检索尽力（搜狗 → Bing → DuckDuckGo），失败时输出官方站内检索入口（gov.cn / 人民网 / Bing），明确标注“需人工确认”。

标签规则（保守）：

- 没有高相关官方来源 → `unverified`。
- 有高相关官方来源 → `no_issue_found`，同时在 headline 注明“仍需核对原文语境”。
- 输入含“近日/今天”等且来源发布时间早于一年 → 追加 `stale_content`。
- `needsHumanReview` 始终为 true。

## 9. 前端诊断页（00:05）

新增 / 修改：

- `apps/web/src/views/diagnose/index.vue`：输入区（原文 + 图片链接）、诊断卡、证据折叠、反馈按钮、历史诊断侧栏。
- `apps/web/src/views/diagnose/composables/useDiagnosis.ts`：提交诊断、加载历史、提交反馈。
- `apps/web/src/api/resources.ts`：诊断卡片类型与 `createDiagnosis` / `listDiagnoses` / `getDiagnosis` / `submitDiagnosisFeedback`。
- `apps/web/src/router/index.ts`：新增 `/diagnose`，标题「可信度诊断」。
- `apps/web/src/components/AppSidebar.vue`：侧栏新增「可信度诊断」入口。
- `apps/web/src/components/OsIcon.vue`：新增 `shield` 图标。

交互约定：

- 诊断卡顶部一句话定性 + 「需人工确认」标记。
- 标签旁提供「确认 / 误报」按钮，提交后显示已确认或已标记误报。
- 证据用 `<details>` 折叠，展开显示摘录与「打开原文」。
- 无证据时提示改用「官方检索入口」人工核对。
- 检测器状态折叠展示，避免干扰主报告。

## 10. DeepSeek 官方搜索接入（00:40）

参考 OpenStudy `app/services/ai/web_search_service.py`：

- 官方 Search：`POST https://api.deepseek.com/v1/tools/search`
  - body：`{ query, count, ori_question, need_content: false }`
  - 响应：`results[]`，含 `title / url / snippet / summary / site_name / date`
- 官方 Fetch：`POST https://api.deepseek.com/v1/tools/fetch`
  - body：`{ url }`，响应含 `title / content`（Markdown）

goodnews 实现：

- 新增 `apps/server/src/services/diagnosis/deepseek-search.ts`
  - `usableDeepSeekKey()`：只接受 `sk-` 开头、长度 ≥ 20、Base URL 含 `deepseek.com` 的 Key；本地网关 Key 不发给官方端点。
  - `searchWithDeepSeek()`：20s 超时，错误码 400/401/402/403/404/429 映射为人话。
  - `fetchWithDeepSeek()`：抓取失败返回 null，由调用方回退 HTML。
- `search.ts` 的 `searchPrimarySources()` 改为：DeepSeek 官方搜索优先，失败或结果不相关时回退搜狗/Bing/DDG HTML，再不行走人工检索入口。
- `fetchExcerpt()` 改为：DeepSeek Fetch 优先，失败回退 HTML 抓取。
- 检测器状态写入 `provider=deepseek-search` 或 `provider=html`，便于区分。
- 补充央媒/门户来源分级：cri.cn、china.com.cn、cyol.com 归官方；新浪/网易/腾讯/搜狐/凤凰归媒体。

## 11. 复制按钮（00:45）

OpenStudy 的 `.msg-copy-btn` 规格：

- `padding: 3px 7px`
- `border-radius: 6px`
- `font-size: 12px`
- 图标与文字间距 `3px`
- 透明背景，hover 用 `--os-bg-hover`
- 颜色 `--os-text-4` → hover `--os-text-2`

goodnews 新增 `apps/web/src/components/CopyButton.vue`，尺寸与间距按上述规格复刻；诊断卡场景改为常显（OpenStudy 是 hover 显示）。已接入三处：

1. 诊断结论旁「复制结论」
2. 每条证据摘录旁「复制摘录」
3. 待核实线索标题旁「复制线索」
