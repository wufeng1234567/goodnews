# 代码改动记录

## 改动文件

### 1. `apps/web/src/views/collect/sources.css`

| 位置 | 改动 | 原因 |
| --- | --- | --- |
| `.sources` | `display: grid; grid-template-columns: 260px minmax(0, 1fr)` → `display: flex; flex-wrap: wrap; align-items: flex-start` | 固定两列在容器变窄时会先把右栏压扁；flex-wrap 让右栏在不满足最小宽度时整块换行 |
| `.sources__list` | 新增 `flex: 0 1 260px; min-width: min(220px, 100%)` | 保持左栏既有 260px 视觉宽度，极窄屏允许收缩 |
| `.sources__docs` | `min-width: 0` → `flex: 1 1 520px; min-width: min(520px, 100%)` | 给文档列表一个可用的最小宽度，低于该宽度时换行而不是挤压表格 |
| `.sources__head` | 横向 flex + `space-between` → `flex-direction: column; gap: 10px` | 232px 宽内横向排不下标题块与两个按钮，改为上下层级 |
| `.sources__actions` | `flex-wrap: wrap; gap: 6px` → `display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px` | 两个操作按钮等宽对齐，不再折成不对齐的上下两行 |
| `.sources__all` | 新增 `width: 100%` | 让按钮撑满所在网格列 |
| `.sources__table` | 新增 `min-width: 480px` | 与 `overflow-x: auto` 配合，窄容器里保留列宽、横向滚动兜底 |
| 新增 `@container (max-width: 800px)` | 采集源列表整行 + `grid-template-columns: repeat(auto-fill, minmax(170px, 1fr))`，按钮区 `max-width: 340px` | 右栏换行后左栏不再固定 260px，避免右侧大块空白；小屏下按钮不会被拉成超长条 |

### 2. `apps/web/src/views/collect/index.vue`

| 位置 | 改动 | 原因 |
| --- | --- | --- |
| `.collect` | 新增 `container-type: inline-size` | 为上面的容器查询提供容器，按真实可用宽度而非视口宽度响应 |
| `@media (max-width: 760px)` | `.sources { grid-template-columns: 1fr }` → `flex-direction: column`，并让 `.sources__list / .sources__docs` 撑满整行 | 原规则在 flex 布局下已失效；窄屏强制单列 |

未改动任何文案、按钮行为、接口与数据逻辑。

## 踩坑与处理

1. **媒体查询位置找错**：`@media (max-width: 760px)` 实际写在 `index.vue` 的 scoped 样式里，不在 `sources.css`。第一次编辑 `sources.css` 时 `oldString` 未匹配，确认位置后再改。
2. **换行后的空白**：只改头部后，820px 视口出现「左栏 260px + 右侧 520px 空白」。补容器查询把采集源列表改为网格后消除。
3. **截图误判**：560px 截图肉眼看起来按钮像 235px 宽，`getBoundingClientRect` 实测为 166px，按实测数据为准，避免按错觉再改。
4. **一次瞬时 500**：560px 首次截图时后端返回 HTTP 500（页面显示「请求失败」），随后同一接口连续 3 次 curl 均为 200，重截正常。判断为开发服务瞬时不可用，与本次样式改动无关，未做额外处理。

## 验证方式

用本机 Chrome + `playwright-core`（项目已有依赖）headless 打开 `http://127.0.0.1:5173/collect`，在 1440 / 900 / 820 / 560 四种视口下读取布局尺寸并截图，脚本运行于系统临时目录、用后删除，未写入仓库。