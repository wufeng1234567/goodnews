import type {
  CreateIntelFeedbackInput,
  IntelDiagnosticsSnapshot,
  IntelFeedbackEntry,
  IntelMemoryItem,
  KeywordSearchReport,
  XBloggerPostView,
  XBloggerView
} from '@goodnews/contracts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { GoodNewsClient } from './client.js'
import {
  compactBloggerPosts,
  compactDomesticHotItems,
  compactGlobalHotItems,
  compactIntelMemoryItems,
  compactSearchReport,
  currentServerTime,
  type CompactableGlobalHotItem,
  type CompactableHotItem
} from './formatters.js'
import { registerReadSourceTools } from './tools-read.js'
import { registerSocialCommentTools } from './tools-social.js'
import { registerTraceTools } from './tools-trace.js'

function textOk(payload: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }]
  }
}

function textErr(err: unknown) {
  const message = err instanceof Error ? err.message : String(err)
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `GoodNews 工具调用失败：${message}` }]
  }
}

async function runSafe(fn: () => Promise<unknown>) {
  try {
    return textOk(await fn())
  } catch (err) {
    return textErr(err)
  }
}

function deriveTitleFromUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl)
    return `${u.hostname}${u.pathname === '/' ? '' : u.pathname}`.slice(0, 120)
  } catch {
    return rawUrl.slice(0, 120)
  }
}

function buildQueryString(params: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams()
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && String(val).trim() !== '') {
      qs.set(key, String(val))
    }
  }
  const encoded = qs.toString()
  return encoded ? `?${encoded}` : ''
}

/** 注册 18 个纯数据采集 / 通用深读 / 社媒评论采集与消费口碑洞察 / 博主历史与多跳溯源 / 信源信誉账本 / 本地记忆检索 / 管理 / 自我迭代 MCP 工具（全部默认关闭内置重复 LLM）。 */
export function registerGoodNewsTools(server: McpServer, client: GoodNewsClient): void {
  server.registerTool(
    'goodnews_search',
    {
      description:
        '跨信源基础搜索（X 博主库+全球热榜+免费索引+网页补搜 / B站视频（附采集价值甄别 collectAdvisory）/ Reddit 零403子版块+公开索引快召回 / HN / GitHub 仓库+实时 Issue & PR / V2EX 精准节点 + Linux.do & NodeSeek 极客社区）。支持 focusPreset（如传 "learn" 启用找优质教程/反 SEO 内容农场模式），结果自动透出历史信誉预警 reputation 与质量提示 qualityHints。不替代也不阻断宿主自带 web_search/search_web。每条结果均附带 platform、source、publishedDate、publishedTime 与 sourceCitation，向用户输出时务必写清「检索平台 + 消息来源 + 具体到日的发布时间（如 2026-12-06 09:11，严禁模糊时间）」。',
      inputSchema: {
        query: z.string().min(1).max(200).describe('搜索关键词，支持中英文混合查询'),
        scope: z.enum(['all', 'overseas', 'domestic']).optional().describe('范围，默认 all'),
        timeRange: z
          .enum(['24h', '7d', '30d', '90d', 'all'])
          .optional()
          .describe('时间窗，默认 30d'),
        focusPreset: z
          .enum(['auto', 'deals', 'learn', 'pitfalls', 'alternatives', 'tech_updates'])
          .optional()
          .describe(
            '检索意图预设，默认 auto；传 learn 启用找优质教程/反 SEO 内容农场模式（优先官方文档、活跃开源仓库与社区口碑，降权搬运农场），亦可选 deals / pitfalls / alternatives / tech_updates'
          ),
        channels: z
          .array(z.enum(['x', 'reddit', 'web', 'bilibili', 'domestic_news', 'zh_guides', 'github', 'hn']))
          .optional()
          .describe('指定检索通道，不填则按 scope 自动匹配'),
        includeAds: z.boolean().optional().describe('是否包含疑似广告/代充条目，默认 false'),
        limit: z.number().int().min(1).max(40).optional().describe('最多返回条数，默认 15')
      }
    },
    async (args) =>
      runSafe(async () => {
        const report = await client.requestJson<KeywordSearchReport>('POST', '/search', {
          query: args.query,
          ...(args.scope ? { scope: args.scope } : {}),
          ...(args.timeRange ? { timeRange: args.timeRange } : {}),
          ...(args.focusPreset ? { focusPreset: args.focusPreset } : {}),
          ...(args.channels ? { channels: args.channels } : {}),
          useLlm: false
        })
        return compactSearchReport(report, {
          ...(args.includeAds !== undefined ? { includeAds: args.includeAds } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {})
        })
      })
  )

  server.registerTool(
    'goodnews_x_posts',
    {
      description:
        '秒查本地已缓存的免登录重点 X 博主历史推文，支持按分组、博主 handle、关键词与时间范围筛选。每条均带 platform、source、publishedDate、publishedTime 与 sourceCitation，向用户输出时务必标明来源平台、博主与精确发布时间。',
      inputSchema: {
        q: z.string().max(200).optional().describe('按正文/中文摘要关键词筛选'),
        handle: z.string().max(60).optional().describe('指定 X 博主 handle（可不带 @）'),
        groupName: z.string().max(60).optional().describe('按分组名称筛选'),
        timeRange: z.enum(['24h', '7d', '30d', '90d']).optional().describe('时间窗，默认 30d'),
        limit: z.number().int().min(1).max(50).optional().describe('返回条数上限，默认 20')
      }
    },
    async (args) =>
      runSafe(async () => {
        const safeLimit = args.limit ?? 20
        const query = buildQueryString({
          mode: 'tracked',
          timeRange: args.timeRange ?? '30d',
          handle: args.handle?.replace(/^@+/, ''),
          groupName: args.groupName,
          q: args.q,
          limit: safeLimit
        })
        const res = await client.requestJson<{ items: XBloggerPostView[] }>(
          'GET',
          `/x/bloggers/posts${query}`
        )
        const items = compactBloggerPosts(res.items ?? [], safeLimit)
        return { serverTime: currentServerTime(), totalReturned: items.length, items }
      })
  )

  server.registerTool(
    'goodnews_x_refresh',
    {
      description: '触发免登录 FxEmbed 批量刷新重点关注的 X 博主动态（零账号风险，支持全量、指定分组或指定 handles）。',
      inputSchema: {
        handles: z.array(z.string().min(1)).max(50).optional().describe('仅刷新指定 handles'),
        groupName: z.string().max(60).optional().describe('仅刷新指定分组'),
        timeRange: z.enum(['24h', '7d', '30d', '90d']).optional().describe('时间范围，默认 7d')
      }
    },
    async (args) =>
      runSafe(async () => {
        const stream = await client.streamCapture('/x/bloggers/capture/stream', {
          mode: 'tracked',
          timeRange: args.timeRange ?? '7d',
          ...(args.handles ? { handles: args.handles } : {}),
          ...(args.groupName ? { groupName: args.groupName } : {}),
          useLlm: false
        })
        const failed = stream.batches.filter((b) => b.status !== 'ok')
        return {
          serverTime: currentServerTime(),
          okCount: stream.batches.length - failed.length,
          failedCount: failed.length,
          failedBatches: failed,
          totalItems: stream.totalItems,
          ...(stream.newCount !== undefined ? { newCount: stream.newCount } : {}),
          usedAccounts: stream.usedAccounts,
          warnings: stream.warnings,
          ...(stream.error ? { error: stream.error } : {})
        }
      })
  )

  registerReadSourceTools(server, client, runSafe)
  registerSocialCommentTools(server, client, runSafe)
  registerTraceTools(server, client, runSafe)

  server.registerTool(
    'goodnews_memory_search',
    {
      description:
        '检索 GoodNews 本地 SQLite FTS5 情报记忆库（自动沉淀历次深读过的 GitHub Issue/PR、X 推文、HN、V2EX、Telegram 与网页全文），毫秒级召回已验证过的报错解法、实操配置与一手出处，每条均带精确发布日期与 sourceCitation。',
      inputSchema: {
        q: z
          .string()
          .min(1)
          .max(200)
          .describe('全文检索关键词（支持报错码、接口路径、产品名与中英文混合词）'),
        platform: z
          .string()
          .max(40)
          .optional()
          .describe('可选平台过滤（如 GitHub / X (Twitter) / Hacker News / V2EX / Telegram / Webpage）'),
        limit: z.number().int().min(1).max(40).optional().describe('最多返回条数，默认 15')
      }
    },
    async (args) =>
      runSafe(async () => {
        const safeLimit = args.limit ?? 15
        const qs = buildQueryString({
          q: args.q,
          platform: args.platform,
          limit: safeLimit
        })
        const res = await client.requestJson<{ items: IntelMemoryItem[] }>(
          'GET',
          `/intel/memory${qs}`
        )
        const nowMs = Date.now()
        const items = compactIntelMemoryItems(res.items ?? [], safeLimit, nowMs)
        return {
          serverTime: currentServerTime(nowMs),
          totalReturned: items.length,
          items
        }
      })
  )

  server.registerTool(
    'goodnews_hot_feeds',
    {
      description:
        '读取 GoodNews 全球热榜精选（global_hot，已按时间衰减排序）或国内热榜直抓结果，支持分类和关键词过滤。每条均带 platform、sourceName、publishedDate、publishedTime 与 sourceCitation，输出新闻时务必逐条标明检索平台、来源与精确到日的发布时间。',
      inputSchema: {
        scope: z.enum(['global', 'domestic']).optional().describe('global（默认）或 domestic'),
        category: z.enum(['all', 'ai', 'tech', 'politics', 'other']).optional().describe('global 分类过滤'),
        q: z.string().max(200).optional().describe('标题/摘要过滤词'),
        keyword: z.string().max(100).optional().describe('domestic 模式下的搜索词'),
        refresh: z.boolean().optional().describe('global 模式下是否先免 LLM 刷新一次，默认 false'),
        limit: z.number().int().min(1).max(50).optional().describe('返回条数上限，默认 20')
      }
    },
    async (args) =>
      runSafe(async () => {
        const limit = args.limit ?? 20
        if (args.scope === 'domestic') {
          const kw = (args.keyword ?? args.q ?? 'AI').trim() || 'AI'
          const res = await client.requestJson<{
            items: CompactableHotItem[]
            warnings?: string[]
          }>('POST', '/hot', { keyword: kw, limit })
          return {
            serverTime: currentServerTime(),
            scope: 'domestic',
            keyword: kw,
            warnings: res.warnings ?? [],
            items: compactDomesticHotItems(res.items ?? [], limit)
          }
        }

        if (args.refresh) {
          await client.requestJson('POST', '/global-hot/refresh', {
            ...(args.category ? { category: args.category } : {}),
            useLlm: false,
            limit
          })
        }

        const qs = buildQueryString({
          category: args.category,
          q: args.q,
          status: 'kept',
          limit
        })
        const res = await client.requestJson<{
          items: CompactableGlobalHotItem[]
          totalKept: number
          totalDropped: number
        }>('GET', `/global-hot${qs}`)
        return {
          serverTime: currentServerTime(),
          scope: 'global',
          totalKept: res.totalKept,
          totalDropped: res.totalDropped,
          items: compactGlobalHotItems(res.items ?? [], limit)
        }
      })
  )

  server.registerTool(
    'goodnews_inspect_topic',
    {
      description: '针对具体文章、优惠活动页或开源项目链接抓取页面正文并汇总社区真实口碑评价与踩坑点。',
      inputSchema: {
        url: z.string().url().describe('待核查的目标 URL'),
        title: z.string().max(400).optional().describe('条目名称或标题，不填则从 URL 推导'),
        summary: z.string().max(3000).optional().describe('补充背景摘要'),
        sourceName: z.string().max(120).optional().describe('来源名'),
        forceRefresh: z.boolean().optional().describe('是否跳过缓存强制重新核查')
      }
    },
    async (args) =>
      runSafe(async () => {
        const res = await client.requestJson<{
          verdict: string
          verdictReason: string
          quotaAndPrice: string
          summary: string
          steps: string[]
          pitfalls: string[]
          communityNotes: Array<{
            source: string
            title: string
            snippet: string
            url: string
            sentiment: string
          }>
          webpageRead: boolean
          url: string
        }>('POST', '/inspect', {
          url: args.url,
          title: args.title?.trim() || deriveTitleFromUrl(args.url),
          ...(args.summary ? { summary: args.summary } : {}),
          ...(args.sourceName ? { sourceName: args.sourceName } : {}),
          ...(args.forceRefresh !== undefined ? { forceRefresh: args.forceRefresh } : {})
        })
        return {
          url: res.url,
          verdict: res.verdict,
          verdictReason: res.verdictReason,
          quotaAndPrice: res.quotaAndPrice,
          summary: res.summary,
          steps: res.steps,
          pitfalls: res.pitfalls,
          webpageRead: res.webpageRead,
          communityNotes: (res.communityNotes ?? []).slice(0, 8)
        }
      })
  )

  server.registerTool(
    'goodnews_manage_sources',
    {
      description: '管理 GoodNews 的长期信源（查看/新增/导入预设 X 重点博主）与本地知识书签（查看/收藏）。',
      inputSchema: {
        action: z
          .enum([
            'list_bloggers',
            'add_bloggers',
            'list_presets',
            'import_presets',
            'list_bookmarks',
            'save_bookmark'
          ])
          .describe('操作动作'),
        rawText: z.string().max(5000).optional().describe('add_bloggers 时粘贴的 @handle 或 x.com 主页文本'),
        handles: z.array(z.string().min(1)).max(100).optional().describe('博主 handle 列表'),
        groupName: z.string().max(60).optional().describe('博主分组名称'),
        q: z.string().max(200).optional().describe('list_bookmarks 时的过滤关键词'),
        url: z.string().max(2000).optional().describe('save_bookmark 目标 URL'),
        title: z.string().max(300).optional().describe('save_bookmark 标题'),
        summary: z.string().max(1000).optional().describe('save_bookmark 摘要'),
        sourceName: z.string().max(100).optional().describe('save_bookmark 来源'),
        tag: z.enum(['羊毛', '工具', '教程', '避坑', '其他']).optional().describe('书签标签'),
        note: z.string().max(500).optional().describe('书签备注')
      }
    },
    async (args) =>
      runSafe(async () => {
        switch (args.action) {
          case 'list_bloggers': {
            const qs = buildQueryString({ groupName: args.groupName })
            const res = await client.requestJson<{ items: XBloggerView[]; groups: string[] }>(
              'GET',
              `/x/bloggers${qs}`
            )
            return {
              total: res.items.length,
              groups: res.groups,
              items: res.items.map((b) => ({
                handle: `@${b.handle}`,
                groupName: b.groupName,
                enabled: b.enabled,
                pinned: b.pinned,
                lastStatus: b.lastStatus,
                lastFetchedAt: b.lastFetchedAt
              }))
            }
          }
          case 'add_bloggers':
            return client.requestJson('POST', '/x/bloggers', {
              ...(args.rawText ? { rawText: args.rawText } : {}),
              ...(args.handles
                ? { items: args.handles.map((h) => ({ handle: h.replace(/^@+/, '') })) }
                : {}),
              ...(args.groupName ? { groupName: args.groupName } : {})
            })
          case 'list_presets':
            return client.requestJson('GET', '/x/bloggers/presets')
          case 'import_presets':
            return client.requestJson('POST', '/x/bloggers/presets/import', {
              ...(args.handles ? { handles: args.handles } : {})
            })
          case 'list_bookmarks':
            return client.requestJson(
              'GET',
              `/bookmarks${buildQueryString({ q: args.q, limit: 30 })}`
            )
          case 'save_bookmark':
            if (!args.url || !args.title) {
              throw new Error('save_bookmark 需要同时提供 url 与 title')
            }
            return client.requestJson('POST', '/bookmarks', {
              url: args.url,
              title: args.title,
              sourceType: 'manual',
              ...(args.summary ? { summary: args.summary } : {}),
              ...(args.sourceName ? { sourceName: args.sourceName } : {}),
              ...(args.tag ? { tag: args.tag } : {}),
              ...(args.note ? { note: args.note } : {})
            })
        }
      })
  )

  server.registerTool(
    'goodnews_diagnostics',
    {
      description:
        '自我迭代核心工具：读取 GoodNews 运行态健康快照（重点博主保鲜度/失败名单、免费搜索索引配置、最近 10 次搜索召回与失败通道、积压待改反馈条目）。',
      inputSchema: {}
    },
    async () =>
      runSafe(() => client.requestJson<IntelDiagnosticsSnapshot>('GET', '/intel/diagnostics'))
  )

  server.registerTool(
    'goodnews_log_feedback',
    {
      description:
        '记录情报调研后的自我迭代反馈（召回质量 1-5 分、数据盲区/噪声缺口、具体可落地的系统或代码改进建议），供后续 Agent 自检迭代。',
      inputSchema: {
        query: z.string().min(1).max(300).describe('本次用户调研的问题或关键词'),
        hostAgent: z
          .string()
          .max(80)
          .optional()
          .describe('当前宿主 Agent 名称（如 antigravity / deepseek-harness）'),
        intent: z.string().max(80).optional().describe('调研意图（deals / fact_check / briefing 等）'),
        usedTools: z.array(z.string()).max(20).optional().describe('本次调用过的 GoodNews 工具名'),
        recallCount: z.number().int().min(0).max(500).optional().describe('本次实际采信的证据条数'),
        qualityScore: z.number().int().min(1).max(5).describe('整体召回质量评分（1 最差 ~ 5 极佳）'),
        gaps: z.array(z.string().min(1).max(400)).max(20).optional().describe('暴露出的具体数据或召回缺口'),
        suggestions: z
          .array(z.string().min(1).max(400))
          .max(20)
          .optional()
          .describe('建议 GoodNews 如何改进（新增博主/调整查询拆分/修复解析等）'),
        appliedActions: z
          .array(z.string().min(1).max(300))
          .max(20)
          .optional()
          .describe('Agent 当场已直接通过工具执行的改善动作')
      }
    },
    async (args) =>
      runSafe(() =>
        client.requestJson<IntelFeedbackEntry>(
          'POST',
          '/intel/feedback',
          args satisfies CreateIntelFeedbackInput
        )
      )
  )

  server.registerTool(
    'goodnews_list_feedback',
    {
      description: '查看积压的自我迭代改进建议列表，或在落实修复后更新反馈条目的状态为 applied / dismissed。',
      inputSchema: {
        action: z.enum(['list', 'update']).optional().describe('list（默认）或 update'),
        status: z.enum(['open', 'applied', 'dismissed']).optional().describe('按状态筛选或要更新的目标状态'),
        id: z.string().optional().describe('action=update 时必填的反馈记录 ID'),
        appliedActions: z.array(z.string().min(1)).optional().describe('action=update 时附加已执行的修正描述'),
        limit: z.number().int().min(1).max(100).optional().describe('list 返回数量上限，默认 20')
      }
    },
    async (args) =>
      runSafe(async () => {
        if (args.action === 'update') {
          if (!args.id) throw new Error('action=update 时必须提供反馈条目 id')
          return client.requestJson<IntelFeedbackEntry>('PATCH', `/intel/feedback/${encodeURIComponent(args.id)}`, {
            ...(args.status ? { status: args.status } : {}),
            ...(args.appliedActions ? { appliedActions: args.appliedActions } : {})
          })
        }
        const qs = buildQueryString({ status: args.status, limit: args.limit ?? 20 })
        return client.requestJson<{ items: IntelFeedbackEntry[] }>('GET', `/intel/feedback${qs}`)
      })
  )
}
