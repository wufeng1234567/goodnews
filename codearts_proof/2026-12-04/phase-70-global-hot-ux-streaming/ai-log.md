# AI 交互摘要（Phase 70：极简交互重构、无弹窗静默抓取与实时 SSE 过程）

## 1. 诊断用户反馈与开发画像对照

- 复核用户反馈与问题截图（Chrome 弹出「谁在使用 Chrome?」个人资料选择器）：
  1. **弹窗根因**：`x-cdp.ts` 与 `login-service.ts` 对 `--user-data-dir` 传入了相对路径 `data-dev\browser-profiles\x` 且缺少 `--profile-directory=Default` 与 `--disable-features=ProfilePickerOnStartup`；Windows 下 Chrome 会回退到默认个人配置目录从而弹出多用户选择窗口。
  2. **登录保存与入口割裂**：用户需跳出至 `/settings` 才能看到 X 登录入口，且缺少“先登录 -> 选信源 -> 开始抓取”的直观先后流。
  3. **黑盒等待无反馈**：点击刷新后只显示静态文本等待，违背开发者画像中「长耗时操作须实时展示等待状态与中间过程」「界面极简、低心智负担、发丝线去重框」「关闭重启保留现场」等习惯。

## 2. 方案设计与落地结论

1. **Chrome 绝对路径隔离与后台 `--headless=new` 静默抓取**：
   - 将所有 Chrome Profile 统一解析为绝对路径，注入 `--profile-directory=Default` 与 `--disable-features=ProfilePickerOnStartup`；
   - `captureXHot` 严格以暗号库 `credentials.resolveCookie('x')` 为登录态单一权威源：未登录直接返回 `auth_required` 跳过、零浏览器拉起；已登录时通过专用端口 `18631` 启动 `--headless=new` + `windowsHide: true` 后台会话并自动关闭子进程，实现全程零弹窗抓取。
2. **全链路 SSE 流式推送**：
   - 后端新增 `POST /api/v1/global-hot/refresh/stream`，逐源推送 `source_start` / `source_done`（含即时预览标题）、规则初筛即时列表 `triage_done` 与逐批中文速览补全 `flash_batch`，支持前端中途「停止抓取」立即中断后台连接。
3. **三步一体极简界面重构**：
   - 在采集页顶部收拢「① 登录 X / X 已登录（弹出管理+行内人工接管栏）-> ② 信源 N/10 -> ③ 开始抓取 / 停止」，去卡片嵌套改为发丝线 2 行列表、首屏骨架屏、限高透明细滚动条实时过程条与 `localStorage` 状态记忆。
