# Phase 97 - 调研与排错记录

- 首次调用 GoodNews MCP 时发现本地 `18610` 后端未运行，随后通过后台进程静默拉起编译版后端 `apps/server/dist/main.js`（`PORT=18610`，`DATA_DIR=data-dev`，指向 8.54MB 的真实 `apps/server/data-dev/goodnews.db`）。
- 踩坑与定位：
  - 初期误将 `DATA_DIR` 传为仓库根 `d:\goodnews\goodnews_ts\data-dev` 导致读到空库，立刻核对 `goodnews.db` 位置并切回 `apps/server/data-dev`，恢复全部 16 位博主与历史数据。
  - 实测发现 `goodnews_x_refresh` 虽已入库 12-05/12-06 新推文，但 MCP 侧 `streamCapture` 返回 `totalItems: 0`，已记录至自迭代反馈供后续修复。
- 本轮未修改业务代码，仅做双引擎真机搜索测试与遥测闭环。
