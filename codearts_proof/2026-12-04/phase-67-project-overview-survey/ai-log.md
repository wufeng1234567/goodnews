# AI 交互摘要

## 调研范围与方法

1. 读取根目录与工程配置文件（`AGENTS.md`、`README.md`、`package.json`、`eslint.config.js`、`start-goodnews.bat`、`start-dev.bat`）。
2. 遍历 `packages/contracts`、`apps/server/src`、`apps/web/src` 与 `goodnews_python/README.md`，核对各模块真实落地情况。
3. 核查本机监听端口、`http://127.0.0.1:3100/api/v1/{health,capabilities,sources}` 返回状态，以及工作区 `git status` 与近期提交历史（已至 `phase-66-diagnosis-report-structure`）。

## 核心梳理结论

### 1. 两代项目演进
- `goodnews_python`（只读存档）：FastAPI + LangGraph + OpenAI SDK + Scrapy/Playwright + PostgreSQL 16 + Neo4j 5.26 + Redis。
- `goodnews_ts`（当前主力）：pnpm Monorepo（`@goodnews/contracts` + `@goodnews/server` + `@goodnews/web`），单进程 Fastify 5 + `better-sqlite3`（WAL + FTS5 trigram），默认绑定 `127.0.0.1`，彻底去除外部数据库与 Docker 依赖。

### 2. 已实现核心功能矩阵
- **智能对话首页 `/`**：SSE 流式输出与 `reasoning_content` 思考计时展示、13 类生成式 UI 卡片、图片上传/粘贴预览 + Windows 原生 `Windows.Media.Ocr` 识别 + 多模态图片直传、`.pdf`/`.docx`（含内嵌图片提取）/`.md`/`.txt` 解析与会话级文件索引、底部模型预设切换（本地 `workbuddy/deepseek-v4.1-flash` 与 DeepSeek 官方）及会话列表搜索/右键复制 ID/弹窗删除。
- **Agent 运行时（10 大工具）**：优先由 LLM Function Calling 调度（最多 3 轮），不可用时自动降级到规则规划 `planSteps`；支持 `collect_comments`、`fetch_hot`（头条/百度/B站三源交错 + LLM 语义筛选）、`fetch_wiki`（维基/百度双百科 + Windows 系统代理探测与搜索降级）、`evaluate_content`、`export_report`、`history_query`、`recall_conversation`、`list_session_files`、`model_config`、`analyze_information`。
- **信息分析工作台 `/diagnose`**：7 阶段流水线（`normalize → plan → search → fetch → align → review → assemble`）：
  - `plan`：LLM 抽取实体与可核查性类型（识别 `internal_policy` 避免空搜）、实体保护检索式过滤、同问或同陈述追问证据复用（2-gram Jaccard >= 0.45 或陈述归一化匹配）。
  - `search`：按 7 大话题选择 10 类国内外来源域，执行 `deepseek-tools` → `html-engines`（带词典站排除、`site:` 校验与中文 2-gram 质量闸）→ `manual-links` 三级链式检索并缓存 1 小时。
  - `align` & `review`：生成观点卡片、来源身份分级与矛盾分栏；证据/归属/红队 3 路专家并行审查（支持 `search_evidence` 补搜回灌）。
  - 前端 `conclusion.ts` + `DiagnosisConclusion.vue`：生成「结论 / 目前能确认 / 还不能确认 / 建议下一步 / 免责声明」正式收束区并支持一键复制全文与标签/要点反馈。
- **手动采集工作台 `/collect`**：
  - 多源采集（Phase 63–65）：IT之家、少数派、Solidot RSS + 微博热搜（免登录 `m.weibo.cn` 站内搜索链接），支持开关管理、URL 归一化与 SHA-256 去重、多词筛选、CSV 导出及一键送入信息分析。
  - 社媒链接采集：Bilibili（公开 API）、抖音（短链解析、`ttwid` 注册与 `vendor/douyin_js` 签名，一级评论匿名、楼中楼需登录）、小红书（`playwright-core` 响应捕获 + 风控识别）；支持定量预览、后台 `JobRunner` 全量任务（最高 5 万条，支持取消与断点续跑）及 `md` / `xlsx` / `txt` 导出。
- **历史评价 `/history` 与六维评价引擎**：4 个量化维度（来源透明度、证据支撑、时效性、完整度）+ 2 个定性维度（立场与情绪、传播质量）+ R2/R3/R4/R9/R11 护栏，历史只读快照回放。
- **设置 `/settings`**：模型网关配置与连接测试、AES-256-GCM 本地密钥加密与掩码、B站/抖音/小红书一键唤起本机 Chrome/Edge 登录抓 Cookie（含小红书非游客态确认）及手动粘贴保存。

## 待留意现状

1. 工作区存在 `phase-64`、`phase-65`、`phase-66` 尚未提交的改动。
2. `README.md` 内容仍停留在 Phase 0–5 阶段，未同步最新的 Phase 66 功能。
3. `eslint.config.js` 的 `ignores` 仅忽略 `'data/**'`，未覆盖 `apps/server/data-dev/**`，导致全仓 `eslint .` 会扫描开发浏览器缓存目录而明显变慢。
4. 知识图谱（`graphEnabled: false`）、图片反搜（`image_reverse`）与评论轻量抽样（`context_sampling`）在架构和契约中已预留，当前默认跳过/关闭。

## 补充：当前仓库 Git 状态核查（2026-12-04 20:45）

1. **目录仓库结构**：`D:\goodnews` 根目录非 Git 仓库，内部包含两个独立仓库：`goodnews_ts`（主力）与 `goodnews_python`（旧版存档）。
2. **`goodnews_ts` 同步与分支状态**：
   - 仅有一个分支 `main`（`HEAD` 在 `0feae9d docs(proof): phase-63 多源采集与清洗去重记录`），无其他分支、worktree 或 stash。
   - 远端 `origin` 指向 `https://gitee.com/wufeng1234567/goodnews_ts.git`，目前停留在 `dd4a538`。
   - 本地 `main` 未配置 upstream tracking，且**领先 `origin/main` 共 26 个本地已提交记录（Phase 47–63）未推送**。
3. **`goodnews_ts` 工作区未提交改动（暂存区为空）**：
   - 共 10 个已修改文件（`+241 / -169` 行）、4 个未追踪源码/单测文件、4 个未追踪证明目录，按阶段可拆分为 4 组独立改动：
     - `phase-64`：多源采集头部与响应式布局（`collect/index.vue`、`sources.css` 及对应证明目录）。
     - `phase-65`：微博热搜免登录移动站内搜索与迁移 `v11`/`v12`（`migrate.ts`、`migrations.ts`、`sources.ts`、`weibo.ts`、`ingest.test.ts` 及对应证明目录）。
     - `phase-66`：信息分析报告线性重排与正式结论区（`diagnose/index.vue`、`DiagnosisReviewPanel.vue`、`PointCard.vue`、`PointList.vue`、`conclusion.ts`、`DiagnosisConclusion.vue`、`diagnosisConclusion.test.ts` 及对应证明目录）。
     - `phase-67`：本次项目功能与仓库状态调研记录（`codearts_proof/2026-12-04/phase-67-project-overview-survey/`）。
4. **`goodnews_python` 状态**：工作区干净，分支 `main`（`cec1e41`）已与 `gitee/main` 对齐，领先 `origin/main`（GitHub）3 个提交。

## 补充：桌面快捷方式 `goodnews.lnk` 启动核查（2026-12-04 20:48–20:51）

1. **快捷方式属性核查**：
   - `TargetPath`：`D:\goodnews\goodnews_ts\start-dev.bat`
   - `WorkingDirectory`：`D:/goodnews/goodnews_ts`
   - `IconLocation`：`D:/goodnews/goodnews_ts/goodnews.ico,0`
   - `Description`：`goodnews 开发模式（5173 热更新）`
   - 注册表 `PATH` 中包含 `C:\Program Files\nodejs`（符号链接至 `D:\nvm\nvm\v22.20.0`），`node v22.20.0` 与 `pnpm 12.4.1` 在桌面启动环境可直接找到。
2. **实测结论与模式差异提醒**：
   - 通过 `Start-Process` 拉起 `C:\Users\liu\Desktop\goodnews.lnk` 后，`127.0.0.1:3100`、`127.0.0.1:5173` 及 Vite `/api/v1/health` 反向代理全部在 25 秒内正常就绪。
   - **与文档差异**：`README.md` 描述的桌面快捷方式指向单窗口生产脚本 `start-goodnews.bat`（`127.0.0.1:3000`），而当前桌面快捷方式实际指向开发热更新脚本 `start-dev.bat`（弹出两个窗口监听 `3100` + `5173`，使用 `apps/server/data-dev/goodnews.db`）。
   - **重复启动注意**：`apps/web/vite.config.ts` 启用了 `strictPort: true`，若旧服务未关闭重复双击，新打开的终端会提示端口占用，已有运行实例不受影响。
