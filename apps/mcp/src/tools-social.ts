import type {
  BilibiliCreatorFeedResult,
  CommentInsightsInput,
  CommentInsightsResult
} from '@goodnews/contracts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { GoodNewsClient } from './client.js'
import {
  buildSourceCitation,
  currentServerTime,
  formatLocalTime,
  formatPublishedTimeFields
} from './formatters.js'
import type { RunSafeFn } from './tools-trace.js'

const TOP_COMMENTS_LIMIT = 30
const NOTE_DESC_MAX_CHARS = 1200
const BILIBILI_SPACE_RE = /(?:https?:\/\/)?space\.bilibili\.com\/(\d+)/i

const SOCIAL_PLATFORM_LABELS: Record<string, string> = {
  bilibili: 'B站',
  douyin: '抖音',
  xiaohongshu: '小红书'
}

type FetchedCommentNode = {
  platformCommentId: string
  parentPlatformCommentId: string | null
  text: string
  likeCount: number
  replyCount: number
  publishedAt: string | null
  depth: number
  replies?: FetchedCommentNode[]
}

type FetchCommentsResponse = {
  content: {
    platform: string
    contentId: string
    url: string
    title: string
    author: string | null
    publishedAt: string | null
    raw?: {
      desc?: unknown
      tags?: unknown
      metrics?: unknown
      stats?: unknown
    }
  }
  comments: FetchedCommentNode[]
  totalFetched: number
  warnings?: string[]
  localContentId: string
  nextCursor?: string | null
}

function clipCommentText(text: string | null | undefined, max = 360): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1)}…`
}

function extractNoteExtras(raw: FetchCommentsResponse['content']['raw']) {
  if (!raw || typeof raw !== 'object') return {}
  const descRaw = typeof raw.desc === 'string' ? raw.desc.trim() : ''
  const noteDesc = descRaw
    ? descRaw.length <= NOTE_DESC_MAX_CHARS
      ? descRaw
      : `${descRaw.slice(0, NOTE_DESC_MAX_CHARS - 1)}…`
    : undefined

  const noteTags = Array.isArray(raw.tags)
    ? raw.tags
        .map((tag) => (typeof tag === 'string' ? tag.trim() : ''))
        .filter(Boolean)
    : []

  const rawMetrics = raw.metrics ?? raw.stats
  const noteMetrics =
    rawMetrics && typeof rawMetrics === 'object' && !Array.isArray(rawMetrics) && Object.keys(rawMetrics).length > 0
      ? rawMetrics
      : undefined

  return {
    ...(noteDesc ? { noteDesc } : {}),
    ...(noteTags.length > 0 ? { noteTags } : {}),
    ...(noteMetrics ? { noteMetrics } : {})
  }
}

function flattenAndPickTopComments(
  nodes: FetchedCommentNode[],
  nowMs: number,
  limit = TOP_COMMENTS_LIMIT
) {
  const flattened: Array<{
    id: string
    text: string
    likeCount: number
    replyCount: number
    isReply: boolean
    publishedAt: string | null
    engagementScore: number
  }> = []
  const seenIds = new Set<string>()

  const visit = (list: FetchedCommentNode[], inheritedReply: boolean): void => {
    for (const node of list) {
      const id = node.platformCommentId || `c-${flattened.length + 1}`
      const text = clipCommentText(node.text, 360)
      const likeCount = Math.max(0, Number(node.likeCount) || 0)
      const replyCount = Math.max(0, Number(node.replyCount) || 0)
      const isReply = inheritedReply || node.depth > 0 || Boolean(node.parentPlatformCommentId)

      if (text && !seenIds.has(id)) {
        seenIds.add(id)
        flattened.push({
          id,
          text,
          likeCount,
          replyCount,
          isReply,
          publishedAt: node.publishedAt ?? null,
          engagementScore: likeCount + replyCount * 2
        })
      }

      if (node.replies && node.replies.length > 0) {
        visit(node.replies, true)
      }
    }
  }

  visit(nodes, false)

  flattened.sort((a, b) => {
    if (b.engagementScore !== a.engagementScore) return b.engagementScore - a.engagementScore
    if (b.likeCount !== a.likeCount) return b.likeCount - a.likeCount
    if (b.replyCount !== a.replyCount) return b.replyCount - a.replyCount
    return b.text.length - a.text.length
  })

  return flattened.slice(0, limit).map((item) => ({
    id: item.id,
    text: item.text,
    likeCount: item.likeCount,
    replyCount: item.replyCount,
    isReply: item.isReply,
    ...formatPublishedTimeFields(item.publishedAt, nowMs)
  }))
}

/** 注册社媒评论采集与消费口碑洞察 MCP 工具（2 个工具：goodnews_collect_comments / goodnews_comment_insights）。 */
export function registerSocialCommentTools(
  server: McpServer,
  client: GoodNewsClient,
  runSafe: RunSafeFn
): void {
  server.registerTool(
    'goodnews_collect_comments',
    {
      description:
        '抓取 B站（视频评论及 space.bilibili.com UP 主主页近期投稿列表）/ 抖音 / 小红书视频或笔记内容与评论（小红书默认采用 safe_note_only 零登录防风控模式仅提正文图文、标签与互动且 0 封号风险，可选 guarded_comments 受限抓≤60条带 6h 冷却熔断；B站/抖音免登录直采）并落库，返回紧凑摘要：localContentId（可直接传给 goodnews_comment_insights）、平台/作者/标题/总抓取条数、告警信息以及按点赞与回复互动排序的前 30 条代表性评论，避免把数百条原始评论倾倒进上下文。',
      inputSchema: {
        url: z
          .string()
          .trim()
          .min(5)
          .max(2000)
          .describe('B站（含 space.bilibili.com UP 主主页）/ 抖音 / 小红书视频或笔记链接（支持短链与 App 分享链接）'),
        maxComments: z
          .number()
          .int()
          .min(10)
          .max(500)
          .optional()
          .describe('最多抓取评论条数（10~500，默认 80；UP 主主页模式下自动折算为 1~30 条投稿）'),
        includeReplies: z.boolean().optional().describe('是否一并抓取楼中楼回复，默认 true'),
        xhsMode: z
          .enum(['safe_note_only', 'guarded_comments'])
          .optional()
          .describe(
            '可选，小红书防风控模式：safe_note_only（默认零登录仅提正文图文，0 封号风险）或 guarded_comments（受限抓≤60条并带 6h 冷却熔断）'
          )
      }
    },
    async (args) =>
      runSafe(async () => {
        const nowMs = Date.now()
        if (BILIBILI_SPACE_RE.test(args.url)) {
          const feed = await client.requestJson<BilibiliCreatorFeedResult>(
            'POST',
            '/comments/creator',
            {
              url: args.url,
              limit: Math.min(30, Math.max(1, args.maxComments ?? 20))
            }
          )
          if (feed.ok === false && (feed.items?.length ?? 0) === 0) {
            throw new Error(feed.error || '获取 B 站 UP 主投稿列表失败')
          }

          const items = (feed.items ?? []).map((video) => ({
            bvid: video.bvid,
            title: video.title,
            url: video.url,
            playCount: video.playCount,
            commentCount: video.commentCount,
            ...(video.duration ? { duration: video.duration } : {}),
            ...formatPublishedTimeFields(video.publishedAt, nowMs)
          }))

          return {
            serverTime: currentServerTime(nowMs),
            mode: 'creator_feed',
            platform: 'bilibili',
            platformLabel: SOCIAL_PLATFORM_LABELS.bilibili ?? 'bilibili',
            mid: feed.mid,
            author: feed.author,
            profileUrl: feed.profileUrl,
            total: feed.total,
            returnedItems: items.length,
            fetchStrategy: feed.fetchStrategy,
            warnings: feed.warnings ?? [],
            sourceCitation: buildSourceCitation({
              platform: SOCIAL_PLATFORM_LABELS.bilibili ?? 'bilibili',
              source: 'B站 · UP主投稿列表',
              author: feed.author,
              publishedTime: items[0]?.publishedTime ?? '发布日期未标明',
              nowMs
            }),
            items
          }
        }

        const res = await client.requestJson<FetchCommentsResponse>('POST', '/comments/fetch', {
          url: args.url,
          maxComments: args.maxComments ?? 80,
          includeReplies: args.includeReplies ?? true,
          ...(args.xhsMode ? { xhsMode: args.xhsMode } : {})
        })
        const platform = res.content?.platform ?? 'other'
        const platformLabel = SOCIAL_PLATFORM_LABELS[platform] ?? platform
        const contentTimeFields = formatPublishedTimeFields(res.content?.publishedAt ?? null, nowMs)
        const topComments = flattenAndPickTopComments(res.comments ?? [], nowMs, TOP_COMMENTS_LIMIT)
        const noteExtras = extractNoteExtras(res.content?.raw)

        return {
          serverTime: currentServerTime(nowMs),
          localContentId: res.localContentId,
          platform,
          platformLabel,
          title: res.content?.title ?? '',
          author: res.content?.author ?? null,
          url: res.content?.url ?? args.url,
          ...contentTimeFields,
          sourceCitation: buildSourceCitation({
            platform: platformLabel,
            source: `${platformLabel} · 评论采集`,
            author: res.content?.author ?? null,
            publishedTime: contentTimeFields.publishedTime,
            nowMs
          }),
          totalFetched: res.totalFetched ?? topComments.length,
          returnedComments: topComments.length,
          warnings: res.warnings ?? [],
          ...noteExtras,
          comments: topComments
        }
      })
  )

  server.registerTool(
    'goodnews_comment_insights',
    {
      description:
        '消费评价与社媒评论口碑洞察引擎：支持三种输入模式（三选一）——① 传入 localContentId 复用刚抓好的 B站/抖音/小红书本地评论；② 传入 url 一键抓取 B站/抖音/小红书评论并分析；③ 传入 rawText 直接分析用户粘贴的淘宝/京东买家好评差评、追评或自家账号评论区文本（零爬虫风控）。自动折叠水评并输出正/负/疑问统计、品类维度聚类、高信号代表原话、可执行宣推选题钩子、评论区高频 FAQ、广告法合规提醒与可直接落盘的 markdownBrief。',
      inputSchema: {
        contentId: z
          .string()
          .trim()
          .max(120)
          .optional()
          .describe('可选，复用刚通过 goodnews_collect_comments 抓好的本地 localContentId'),
        url: z
          .string()
          .trim()
          .max(2000)
          .optional()
          .describe('可选，直接抓取 B站 / 抖音 / 小红书视频或笔记评论并一键分析'),
        rawText: z
          .string()
          .trim()
          .max(120_000)
          .optional()
          .describe('可选，直接粘贴淘宝 / 京东买家评价、追评或自家账号评论区文本（零爬虫风控）'),
        sourcePlatform: z
          .enum(['bilibili', 'douyin', 'xiaohongshu', 'taobao', 'jd', 'pasted', 'other'])
          .optional()
          .describe('可选，来源平台标识（rawText 粘贴淘宝/京东/社媒评论时推荐指定）'),
        productName: z
          .string()
          .trim()
          .max(120)
          .optional()
          .describe('可选，目标商品、品牌或主题名称（用于品类自动识别与简报标题）'),
        category: z
          .enum(['auto', 'daily_care', 'general'])
          .optional()
          .describe('可选，分析维度模板：auto（默认自动识别）/ daily_care（日化洗护）/ general（通用）'),
        maxComments: z
          .number()
          .int()
          .min(10)
          .max(500)
          .optional()
          .describe('可选，url 实时抓取模式下的最多抓取评论条数（10~500）'),
        includeReplies: z.boolean().optional().describe('可选，url 实时抓取模式下是否抓取楼中楼回复')
      }
    },
    async (args) =>
      runSafe(async () => {
        const contentId = args.contentId?.trim() || undefined
        const url = args.url?.trim() || undefined
        const rawText = args.rawText?.trim() || undefined

        if (!contentId && !url && !rawText) {
          throw new Error(
            '请至少提供 contentId（本地已抓评论 ID）、url（B站/抖音/小红书链接）或 rawText（粘贴的淘宝/京东/评论区评价文本）之一'
          )
        }
        if (url && url.length < 5) {
          throw new Error('url 格式过短，请提供完整的 B站 / 抖音 / 小红书视频或笔记链接')
        }

        const payload: CommentInsightsInput = {
          ...(contentId ? { contentId } : {}),
          ...(url ? { url } : {}),
          ...(rawText ? { rawText } : {}),
          ...(args.sourcePlatform ? { sourcePlatform: args.sourcePlatform } : {}),
          ...(args.productName?.trim() ? { productName: args.productName.trim() } : {}),
          ...(args.category ? { category: args.category } : {}),
          ...(args.maxComments !== undefined ? { maxComments: args.maxComments } : {}),
          ...(args.includeReplies !== undefined ? { includeReplies: args.includeReplies } : {})
        }

        const res = await client.requestJson<CommentInsightsResult>(
          'POST',
          '/comments/insights',
          payload
        )
        const nowMs = Date.now()
        return {
          serverTime: currentServerTime(nowMs),
          ...res,
          generatedTime: formatLocalTime(res.generatedAt) ?? res.generatedAt
        }
      })
  )
}
