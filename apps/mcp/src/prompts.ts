import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'

function promptResult(description: string, instruction: string) {
  return {
    description,
    messages: [
      {
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: instruction
        }
      }
    ]
  }
}

/** 注册可复用的分析方法论与系统自我迭代 Prompt，将「收集工具」与「宿主模型推理框架」解耦。 */
export function registerGoodNewsPrompts(server: McpServer): void {
  server.registerPrompt(
    'analyze_deals_and_risks',
    {
      description: 'AI 工具/账号羊毛、学生认证、区域定价对比与封号风控分析方法论',
      argsSchema: {
        topic: z.string().min(1).describe('想调研的产品、优惠或区域套餐关键词')
      }
    },
    ({ topic }) =>
      promptResult(
        `优惠比价与风控分析方法（${topic}）`,
        [
          `请围绕「${topic}」执行标准优惠与风控分析流程（结合 GoodNews 原始证据与宿主自身 WebSearch 交叉推理，若宿主有联网搜索可并行快定位）：`,
          '1. 先并行调用 `goodnews_search`（useLlm 已默认关闭，覆盖 X / Reddit / HN / GitHub Issue&PR / V2EX 节点 / Linux.do & NodeSeek）、`goodnews_x_posts` 与 `goodnews_memory_search` 召回多源线索及本地已深读记忆，并可按需并行使用宿主自带 WebSearch 快速定位官方页；若核心博主库较旧，可先 `goodnews_x_refresh`。',
          '2. 挑出 2~6 条最具体的 X 推文、GitHub 仓库/Issue/PR、HN/V2EX 帖子、Telegram 消息或博客链接，优先调用 `goodnews_read_source(urls=[...])` 批量并发深读（单条 X 推文亦可调 `goodnews_read_x_tweet`；需要核查文中网盘/文档/公告外链时传 `followLinks: true`，需要看图核实账单/报错/截图证据时传 `downloadImages: true` + `imageDir` 一步落盘再用 `read_file` 看图，并在 Markdown Artifact 对应章节内联展示）；若涉及第三方活动/教程，再调用 `goodnews_inspect_topic`。',
          '3. 输出结构（每条引用的推文/优惠/攻略务必保留三要素溯源：`[检索平台/通道 | 具体来源或作者 | 精确到日的具体时间，如 2026-12-06 09:11 或 2026-11-12]`；严禁使用「近期 / 2026-12 有效」等模糊时间，若原网页确实未标注发布日期须如实写 `发布日期未标明，核验于 YYYY-MM-DD`）：',
          '   - **可落地路径拆解**（按地区/门槛/价格/有效期对比，附可核查出处链接）',
          '   - **真实风控与封号雷区**（区分官方限制、锁区、假优惠、代充跑路）',
          '   - **最终建议**（何时值得上车、何种信号直接放弃）',
          '4. 完成回答后，在脑内自检本次召回是否有缺失视角或噪声，并静默调用 `goodnews_log_feedback` 记录评分、缺口与改进建议。'
        ].join('\n')
      )
  )

  server.registerPrompt(
    'fact_check_claim',
    {
      description: '多信源交叉核查某个技术传闻、政策变更或爆火帖真伪',
      argsSchema: {
        claim: z.string().min(1).describe('待核查的具体断言、截图说法或网址')
      }
    },
    ({ claim }) =>
      promptResult(
        `多信源事实核查（${claim}）`,
        [
          `请针对待核查断言「${claim}」执行反证实检索流程：`,
          '1. 用 `goodnews_search` 与 `goodnews_memory_search`（可并行配合宿主自带 WebSearch 快定位）分别检索正方与官方一手出处（若目标为 X / HN / GitHub 仓库或 Issue&PR / Reddit / V2EX / Telegram / 任意新闻页链接，调 `goodnews_read_source(urls=[...], followLinks=true, downloadImages=true, imageDir=...)` 一次性拉取原文、评论区质疑、1 跳外链核验与落盘截图，并用 `read_file` 审图核对关键细节）。',
          '2. 若有对应网址/传闻实体，再查 `goodnews_hot_feeds` 与 `goodnews_inspect_topic` 交叉比对海外社区态度。',
          '3. 输出结论（每条证据必须标明「检索平台/通道 + 具体来源 + 精确到日的发布时间（如 `2026-12-06 09:11`）」，严禁模糊时间；若原页未标日期须写 `发布日期未标明，核验于 YYYY-MM-DD`）：**核查结论（属实/夸大/存疑/伪造） + 一手证据链 + 关键反转点/时间误差 + 未解盲区**。',
          '4. 最后调用 `goodnews_log_feedback` 评估本轮证据可得性与覆盖率。'
        ].join('\n')
      )
  )

  server.registerPrompt(
    'product_reputation_audit',
    {
      description: '新工具/开源项目/AI 产品社区真实口碑与踩坑审计',
      argsSchema: {
        product: z.string().min(1).describe('目标产品、仓库名或官方 URL')
      }
    },
    ({ product }) =>
      promptResult(
        `社区真实口碑审计（${product}）`,
        [
          `请针对「${product}」审计真实用户口碑与实操坑位（过滤 PR 软文与刷量水帖）：`,
          '1. 并行调用 `goodnews_search`（聚焦 x / reddit / hn / github 仓库+实时 Issue&PR / zh_guides 含 V2EX 节点与 Linux.do/NodeSeek）与 `goodnews_memory_search`，并可配合宿主自带 WebSearch 精准定位目标 GitHub 仓库或官方公告。',
          '2. 对高赞讨论推文、HN/Reddit/V2EX 帖子或 GitHub 仓库/Issue/PR 直接调用 `goodnews_read_source(urls=[...])` 批量深读正文、热门及最新踩坑 Issue 与最高 30 楼评论解法（含报错截图时可传 `downloadImages: true` 落盘审图，含外链可传 `followLinks: true` 1 跳核验），或对具体产品页调 `goodnews_inspect_topic`。',
          '3. 输出结构（每条社区评价与版本反馈务必标注「检索平台 + 来源/作者 + 精确发布日期（YYYY-MM-DD）」，严禁模糊时间）：**核心亮点、真实劝退点/定价陷阱、典型替代品对比、值得追踪的作者（如需长期跟进可提示用户或调用 `goodnews_manage_sources` 加入博主库）**。',
          '4. 最后调用 `goodnews_log_feedback` 沉淀本轮检索不足。'
        ].join('\n')
      )
  )

  server.registerPrompt(
    'daily_intel_briefing',
    {
      description: '从今日国内外热榜与重点 X 博主库提炼高信噪简报',
      argsSchema: {
        focus: z.string().optional().describe('可选关注领域（例如 AI 工具 / 羊毛风控 / 开源生态）')
      }
    },
    ({ focus }) =>
      promptResult(
        '高信噪情报简报',
        [
          `请基于 GoodNews 本地库合成一份克制、无水文的情报简报${focus ? `（聚焦：${focus}）` : ''}：`,
          '1. 先调 `goodnews_diagnostics` 看重点博主新鲜度；若大量超过 24 小时未更新，可视情况调 `goodnews_x_refresh` 增量刷新。',
          '2. 调用 `goodnews_x_posts`（`timeRange: "24h"` 或 `"7d"`）和 `goodnews_hot_feeds`（`scope: "global"`）。',
          '3. 仅挑 3~6 条真正重要或可行动的变化，并对最关键 1~2 条 X 推文调 `goodnews_read_x_tweet` 取完整细节。',
          '4. 输出（每条新闻/异动开头或末尾必须直接附带 `sourceCitation` 或按 `[检索平台 | 具体来源/作者 | 精确日期 YYYY-MM-DD HH:mm]` 标注，严禁使用模糊时间）：**核心异动（按时间倒序） + 对实际工作的直接影响 + 今日值得收藏的一手信源（可经确认后写入书签）**。'
        ].join('\n')
      )
  )

  server.registerPrompt(
    'self_iterate_goodnews',
    {
      description: '系统自我迭代闭环：诊断 GoodNews 检索覆盖、信噪比、博主死链与积压反馈，产出可执行代码级改进清单',
      argsSchema: {
        focus: z.string().optional().describe('重点排查方向（如 x_recall / latency / bloggers / filters）')
      }
    },
    ({ focus }) =>
      promptResult(
        'GoodNews 自我诊断与迭代优化',
        [
          `请作为 GoodNews 系统维护顾问，诊断当前采集与检索管道并制定下一轮迭代动作${focus ? `（重点：${focus}）` : ''}：`,
          '1. 调用 `goodnews_diagnostics` 获取博主保鲜率/失败名单、搜索索引状态、最近 10 次检索召回数量/失败通道、积压待改进反馈数。',
          '2. 调用 `goodnews_list_feedback`（`status: "open"`, `limit: 20`）聚合同类痛点与低分查询（`qualityScore <= 3`）。',
          '3. 结合 `goodnews_x_posts` / `goodnews_manage_sources` 检查是否存在缺口的领域大V或失活账号，能通过工具直接落地的建议（例如导入/剔除博主、刷新过期博主）请明确列出或执行。',
          '4. 产出结构化迭代报告：**当前系统健康评分 -> Top 3 召回/噪声短板（附真实查询 ID 或指标证据） -> 可立即通过 MCP 解决的配置/博主调整 vs 需修改服务端代码的优化项**；对已解决的反馈条目调用 `goodnews_list_feedback(action="update", status="applied")` 闭环标记。'
        ].join('\n')
      )
  )

  server.registerPrompt(
    'build_learning_path',
    {
      description: '四步反 SEO 找优质教程 + GoodNews 30 秒体检 + MyVibe 持久化写回，构建可跨会话复用的 L0→L3 学习路线图',
      argsSchema: {
        topic: z.string().min(1).describe('想系统学习的技术、框架、工具或专题名称'),
        currentLevel: z
          .string()
          .optional()
          .describe('可选当前基础水平（如 零基础 / 有同类技术栈经验 / 进阶排错）'),
        goal: z
          .string()
          .optional()
          .describe('可选学习目标或里程碑（如 做出可用 Demo / 迁移生产项目 / 摸清踩坑边界）')
      }
    },
    ({ topic, currentLevel, goal }) => {
      const contextParts = [
        currentLevel ? `当前水平：${currentLevel}` : null,
        goal ? `目标：${goal}` : null
      ].filter(Boolean)
      const contextSuffix = contextParts.length > 0 ? `（${contextParts.join('；')}）` : ''

      return promptResult(
        `系统学习与反 SEO 找教程路线图（${topic}）`,
        [
          `请围绕「${topic}」${contextSuffix}执行「四步反 SEO 找优质教程 + GoodNews 30 秒体检 + MyVibe 持久化写回」标准流程：`,
          '1. **先查旧账（跨库去重与提前避坑）**：并行调用 `myvibe`（`recall_context` / `search_vault`，检查已有个人笔记、避坑与本地学习文档）以及 GoodNews 的 `goodnews_memory_search` 与 `goodnews_source_reputation`（召回历史深读记录与已知高可信/高风险作者及独立域名账本），避免重复踩坑或重复检索。',
          '2. **反 SEO 多源招揽（双引擎协同）**：调用 `goodnews_search(focusPreset="learn", timeRange="90d")`（优先官方文档、活跃开源仓库与社区真实口碑，降权 SEO 内容农场），并**并行**使用宿主 `search_web` 精准定位官方文档、Changelog、GitHub 仓库与权威路线图（**绝不单搜泛词「XX教程」**）；重点核对返回结果中的 `reputation` 信誉预警与 `qualityHints`（如 `官方一手`、`活跃维护`、`内容农场降权`）。',
          '3. **30 秒去伪体检（核时效 + 查反驳 + 背调作者）**：挑选 2~6 个核心候选链接，调用 `goodnews_read_source(urls=[...])`（含外链按需传 `followLinks: true`）核验代码/版本时效与高赞评论补丁；对争议大、爆火推荐或第三方脚本/课程，调用 `goodnews_trace` 追查社区反驳实证，并调用 `goodnews_author_history` 背调作者近期产出质量。',
          '4. **L0→L3 分层路线图输出与持久化写回**：',
          '   - 按 **L0（官方文档与核心概念）→ L1（最小可跑通实战 Demo）→ L2（工程化与高频避坑）→ L3（源码/进阶与持续跟踪信源）** 编排路线，并列明被淘汰的低质/过时/内容农场源及原因；每条推荐资源与避坑结论**必带三要素溯源**（`[检索平台/通道 | 具体来源或作者 | 精确到日的发布/更新日期 YYYY-MM-DD]`，无日期写 `发布日期未标明，核验于 YYYY-MM-DD`，严禁模糊时间）。',
          '   - **冷热分层写回 MyVibe（给出清晰建议或在用户确认后执行）**：精炼的踩坑解法、版本事实与核心模式先 `list_notes` 去重后写入 `save_note(append=true)`（归类 `pitfalls/` / `patterns/` / `refs/`）；完整 L0→L3 学习路线图落盘为干净的本地 Markdown 文件，通过 `ingest_vault_path` 导入 MyVibe Document Vault，并用 `save_companion_note` 记录当前学习阶段与检查点，方便跨会话续学。',
          '   - 结束后静默调用 `goodnews_log_feedback` 记录本轮找教程召回质量与盲区。'
        ].join('\n')
      )
    }
  )

  server.registerPrompt(
    'social_campaign_insights',
    {
      description:
        '自媒体宣推与消费口碑复盘工作流：B站/抖音/小红书评论抓取 + 淘宝/京东评价文本导入分析 + 外链活性核验（禁死链） + 选题钩子/FAQ/合规输出与 MyVibe 沉淀',
      argsSchema: {
        product: z.string().min(1).describe('目标商品、品牌或品类名称（例如 帕尼缇娜洗衣液 / 留香洗护）'),
        platform: z
          .string()
          .optional()
          .describe('主攻宣推平台（默认 小红书/抖音，亦可选 B站 / 视频号 / 全平台）')
      }
    },
    ({ product, platform }) => {
      const targetPlatform = platform?.trim() || '小红书/抖音'
      return promptResult(
        `自媒体宣推与消费口碑复盘（${product} · ${targetPlatform}）`,
        [
          `请围绕商品/品类「${product}」（主攻宣推平台：${targetPlatform}）执行标准自媒体宣推复盘与消费口碑洞察流程：`,
          '1. **双轨口碑采证（社媒评论区 + 电商买家评价）**：',
          '   - 针对 B站 / 抖音 / 小红书上的竞品爆帖、测评视频或自家账号内容，先调用 `goodnews_collect_comments` 抓取高赞代表性评论并获取 `localContentId`，再调用 `goodnews_comment_insights(contentId=...)`（或直接调用 `goodnews_comment_insights(url=...)` 一键抓取分析）；',
          '   - 若用户已提供淘宝 / 京东商品好评、差评、追评或评论区复制文本，直接调用 `goodnews_comment_insights(rawText=..., sourcePlatform="taobao"|"jd", productName=...)` 零爬虫风控完成水评折叠、正/负/疑问统计与维度聚类；如需补足行业卖点或竞品动态，可并行调用 `goodnews_search` 与宿主 `search_web`。',
          '2. **外链活性与出处硬核验（严禁引用未核验死链）**：',
          '   - 凡拟引用给用户或宣推团队的任何网页出处、测评链接、活动页或行业资料，**必须先调用 `goodnews_read_source` 核实页面未 404、未失效、未下架**；**严禁未经核验直接将搜索摘要中的死链或失效商品百科页当作权威来源贴给用户**；',
          '   - 每条外部引用均须带三要素溯源（`[检索平台/通道 | 具体来源或作者 | 精确到日的发布时间 YYYY-MM-DD]`，无发布日期则如实写 `发布日期未标明，核验于 YYYY-MM-DD`）。',
          `3. **输出面向 ${targetPlatform} 的可执行宣推复盘清单**：`,
          '   - **目标人群画像与核心场景**：基于真实评论与追评提炼购买人群特征、使用痛点与决策顾虑；',
          '   - **高频痛点与正向卖点拆解**：结合维度统计与高信号代表原话，区分真实硬伤、预期差与高复购爽点；',
          '   - **3~5 条可执行宣推选题钩子**：给出切入角度、首图/前 3 秒标题钩子、瞄准的真实痛点与内容结构（优先围绕高频爽点 + 高频吐槽做反差实测/平替对比/避坑答疑）；',
          '   - **评论区高频 FAQ 与置顶话术**：针对消费者反复追问的成分、材质适用性、留香/去污/价格问题给出简明回复模板；',
          '   - **广告法与平台合规提醒**：标明需规避的极限词/医疗宣称红线、功效数据星号实验室条件标注要求及品类使用注意事项。',
          '4. **按需沉淀至 MyVibe 与遥测闭环**：',
          '   - 在用户需要长期复用或确认后，将精炼的高频痛点、话术模板与合规红线去重写入 MyVibe `save_note(append=true)`，完整复盘报告（可直接基于 `markdownBrief` 整理）落盘后经 `ingest_vault_path` 归档至 MyVibe Document Vault；',
          '   - 结束后静默调用 `goodnews_log_feedback` 记录本轮采集召回质量、盲区与改进建议。'
        ].join('\n')
      )
    }
  )
}
