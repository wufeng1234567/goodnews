# 实现记录（2026-11-19，phase-59）

## 一、改动清单

| 文件 | 改动 |
|---|---|
| `apps/server/src/services/hot/service.ts` | 新增 `filterHotItems`（未命中返回空、多词全部命中）；新增 `cleanHotUrl`；`fetch` 不再回退全量、空结果不落库 |
| `apps/server/src/agent/tools.ts` | `fetch_hot` 描述加「未命中不要换词」；summary 改为明确的未命中/命中两态 |
| `apps/server/src/services/llm/prompts/agent.ts` | Tool selection 增加 fetch_hot 未命中不复试规则 |
| `apps/web/src/views/chat/components/BlockRenderer.vue` | 热搜空态文案去掉「已隐藏无关条目」 |
| `apps/server/tests/hot.test.ts` | 新增 8 条：过滤 4 条、URL 清洗 2 条、工具 summary 2 条 |

## 二、关键设计

### 为什么未命中必须返回空

工具返回值是模型的唯一输入。返回无关的全量热榜，等于告诉模型「这里有东西，只是不太对」，模型自然会换词再试。返回空 + 明确文案，模型才会停止。

### 为什么用「全部词命中」而不是「任一命中」

任一命中会让「科技 芯片」命中所有含「科技」的条目，噪声大。全部命中更接近用户意图，且实现只是一次 `every`。

### 为什么保留空的热搜卡片

卡片是用户可见的「确实没有」证据，比只在正文里说一句更直观。只隐藏条目，不隐藏卡片。

## 三、坑与修复

1. **临时脚本触发 lint 警告**
   - 排查用的 `tmp-hot-audit.mjs` / `tmp-hot-verify.mjs` 含 `console.log`，lint 警告从 2 条涨到 15 条；
   - 用完立即删除，lint 回到 2 条既有 warning。
2. **`hot_items` 表被污染**
   - 旧逻辑把回退的全量热榜按关键词「科技」写库，导致历史记录里有一批假的「科技热榜」；
   - 新逻辑空结果不落库；旧数据未清理（不影响检索，只是冗余）。
3. **模型仍会换一次近义词**
   - 修复后实测：科技未命中 → 模型改用「AI」→ 命中 1 条；
   - 这是合理探索，不是死循环；prompt 只约束「未命中不要反复换词」，不禁止一次近义词尝试。

## 四、验证

- 单元测试：`apps/server/tests/hot.test.ts` 8 条通过；全量 36 个文件 / 241 条用例通过；
- 端到端：修复后同一问题只调用 2 次 fetch_hot（未命中 1 次 + AI 命中 1 条），URL 为 `https://www.toutiao.com/trending/7709362078125195290/`，无追踪参数。