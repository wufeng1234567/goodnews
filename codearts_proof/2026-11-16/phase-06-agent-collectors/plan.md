# Phase 6 计划：智能体补全与三平台采集

时间：2026-11-16
状态：实现与自检完成，待提交确认

## 目标

1. 参照 OpenStudy 前台，补全智能体：多步编排、会话切换与恢复、停止/重试。
2. 参照 goodnews_python，补齐三平台登录态与采集链路。
3. 保持暖纸色 + 砖红设计令牌，不引入后台/账号模块。

## 任务清单

| # | 任务 | 状态 |
|---|------|------|
| 1 | 抖音采集：ttwid 注册、一级评论分页、楼中楼（需 sessionid） | 完成 |
| 2 | 抖音详情：缺少 secsdk localStorage，返回 AUTH_REQUIRED | 完成（降级） |
| 3 | 小红书：URL/xsec_token 解析 + 明确 CAPABILITY_UNAVAILABLE | 完成（降级） |
| 4 | 任务断点：cursor 持久化 + resume 接口 | 完成 |
| 5 | Agent 多步：采集 → 评价 → 导出 | 完成 |
| 6 | 会话持久化：input_text + events，支持恢复 | 完成 |
| 7 | 前端：平台登录态卡片、会话切换、重试按钮 | 完成 |
| 8 | 测试：抖音/小红书解析、任务断点、多步规划 | 完成 |
| 9 | 真实端到端：B 站多步采集→评价→导出 | 完成 |
| 10 | 文档与提交 | 待提交 |

## 验收

- [x] typecheck / lint / build 全绿；80 个测试通过
- [x] 设置页三平台 Cookie 导入/掩码/删除
- [x] B 站：详情 + 一级评论 + 楼中楼 + 导出
- [x] 抖音：一级评论可采；详情明确 AUTH_REQUIRED
- [x] 小红书：明确 CAPABILITY_UNAVAILABLE，不伪造
- [x] 任务：cursor 断点与 resume
- [x] Agent 多步实测：collect_comments → evaluate_content → export_report
- [x] 会话恢复：inputText + 19 个事件可回放