import type {
  BilibiliCreatorFeedResult,
  CommentAuthorMeta,
  CommentFetchStats,
  CommentInsightsInput,
  CommentInsightsResult,
  DiscoverSocialVideosResult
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
import { readLocalRecordPayload } from './tools-social-records.js'
import type { RunSafeFn } from './tools-trace.js'

const TOP_COMMENTS_LIMIT = 30
const TOP_HIGHLIGHT_LIMIT = 15
const NOTE_DESC_MAX_CHARS = 1200
const BILIBILI_SPACE_RE = /(?:https?:\/\/)?space\.bilibili\.com\/(\d+)/i

const SOCIAL_PLATFORM_LABELS: Record<string, string> = {
  bilibili: 'B站',
  douyin: '抖音',
  xiaohongshu: '小红书',
  taobao: '淘宝/天猫',
  jd: '京东'
}

type FetchedCommentNode = {
  platformCommentId: string
  parentPlatformCommentId: string | null
  text: string
  likeCount: number
  replyCount: number
  publishedAt: string | null
  depth: number
  authorName?: string | null
  authorUid?: string | null
  authorUrl?: string | null
  ipLocation?: string | null
  authorMeta?: CommentAuthorMeta | null
  replies?: FetchedCommentNode[]
}

type FetchCommentsResponse = {
  content: {
    platform: string
    contentId: string
    url: string
    title: string
    author: string | null
    authorUid?: string | null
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
  fetchStats?: CommentFetchStats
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

function buildCommentHighlights(
  nodes: FetchedCommentNode[],
  nowMs: number,
  limit = TOP_COMMENTS_LIMIT,
  highlightLimit = TOP_HIGHLIGHT_LIMIT
) {
  const textById = new Map<string, string>()
  const indexTexts = (list: FetchedCommentNode[]): void => {
    for (const node of list) {
      if (node.platformCommentId && node.text) {
        textById.set(node.platformCommentId, clipCommentText(node.text, 60))
      }
      if (node.replies && node.replies.length > 0) {
        indexTexts(node.replies)
      }
    }
  }
  indexTexts(nodes)

  const flattened: Array<{
    id: string
    text: string
    likeCount: number
    replyCount: number
    isReply: boolean
    parentCommentId: string | null
    parentPreview: string | null
    publishedAt: string | null
    authorName?: string | null
    authorUid?: string | null
    authorUrl?: string | null
    ipLocation?: string | null
    authorMeta?: CommentAuthorMeta | null
    engagementScore: number
  }> = []
  const seenIds = new Set<string>()

  const visit = (
    list: FetchedCommentNode[],
    inheritedParentId: string | null,
    inheritedParentText: string | null
  ): void => {
    for (const node of list) {
      const id = node.platformCommentId || `c-${flattened.length + 1}`
      const text = clipCommentText(node.text, 360)
      const likeCount = Math.max(0, Number(node.likeCount) || 0)
      const replyCount = Math.max(0, Number(node.replyCount) || 0)
      const parentCommentId = node.parentPlatformCommentId || inheritedParentId || null
      // B 站父评 depth=1、子评 depth=2，需结合 parentPlatformCommentId / 递归层级判定，避免误把父评标成楼中楼
      const isReply = Boolean(inheritedParentId) || Boolean(node.parentPlatformCommentId) || node.depth > 1
      const parentPreview = isReply
        ? (parentCommentId ? textById.get(parentCommentId) : undefined) ?? inheritedParentText ?? null
        : null

      if (text && !seenIds.has(id)) {
        seenIds.add(id)
        flattened.push({
          id,
          text,
          likeCount,
          replyCount,
          isReply,
          parentCommentId: isReply ? parentCommentId : null,
          parentPreview,
          publishedAt: node.publishedAt ?? null,
          ...(node.authorName ? { authorName: node.authorName } : {}),
          ...(node.authorUid ? { authorUid: node.authorUid } : {}),
          ...(node.authorUrl ? { authorUrl: node.authorUrl } : {}),
          ...(node.ipLocation ? { ipLocation: node.ipLocation } : {}),
          ...(node.authorMeta ? { authorMeta: node.authorMeta } : {}),
          engagementScore: likeCount + replyCount * 2
        })
      }

      if (node.replies && node.replies.length > 0) {
        const preview = text ? clipCommentText(text, 60) : null
        visit(node.replies, id, preview)
      }
    }
  }

  visit(nodes, null, null)

  const byEngagement = [...flattened].sort((a, b) => {
    if (b.engagementScore !== a.engagementScore) return b.engagementScore - a.engagementScore
    if (b.likeCount !== a.likeCount) return b.likeCount - a.likeCount
    if (b.replyCount !== a.replyCount) return b.replyCount - a.replyCount
    return b.text.length - a.text.length
  })

  const byLikes = (a: (typeof flattened)[number], b: (typeof flattened)[number]) => {
    if (b.likeCount !== a.likeCount) return b.likeCount - a.likeCount
    if (b.engagementScore !== a.engagementScore) return b.engagementScore - a.engagementScore
    if (b.replyCount !== a.replyCount) return b.replyCount - a.replyCount
    return b.text.length - a.text.length
  }

  const formatBase = (item: (typeof flattened)[number]) => ({
    id: item.id,
    text: item.text,
    likeCount: item.likeCount,
    replyCount: item.replyCount,
    ...(item.authorName ? { authorName: item.authorName } : {}),
    ...(item.authorUid ? { authorUid: item.authorUid } : {}),
    ...(item.authorUrl ? { authorUrl: item.authorUrl } : {}),
    ...(item.ipLocation ? { ipLocation: item.ipLocation } : {}),
    ...(item.authorMeta && Object.keys(item.authorMeta).length > 0 ? { authorMeta: item.authorMeta } : {}),
    ...formatPublishedTimeFields(item.publishedAt, nowMs)
  })

  const comments = byEngagement.slice(0, limit).map((item) => ({
    ...formatBase(item),
    isReply: item.isReply
  }))

  const topParentComments = flattened
    .filter((item) => !item.isReply)
    .sort(byLikes)
    .slice(0, highlightLimit)
    .map(formatBase)

  const topSubReplies = flattened
    .filter((item) => item.isReply)
    .sort(byLikes)
    .slice(0, highlightLimit)
    .map((item) => ({
      ...formatBase(item),
      parentCommentId: item.parentCommentId,
      parentPreview: item.parentPreview
    }))

  return { comments, topParentComments, topSubReplies }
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
        '五大平台（B站 / 抖音 / 小红书 / 淘宝天猫 / 京东）定向内容与热评采集：支持三种模式——① 传入 recordId 零风控直查本地已保存的采集记录与评论者信息（昵称/UID/IP/等级/规格）；② 传入 discoverQuery 发现并甄别 B 站高价值候选视频；③ 传入 url 按预算抓取父热评与高赞楼中楼或追评（亦支持 UP 主投稿）。返回 localContentId、fetchStats、topParentComments、topSubReplies 及 comments。',
      inputSchema: {
        recordId: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .optional()
          .describe('可选，页面复制的采集记录 ID（与 url / discoverQuery 三选一）；零外网请求直读本地完整评论与用户信息'),
        url: z
          .string()
          .trim()
          .min(5)
          .max(2000)
          .optional()
          .describe('B站（含 space UP 主主页）/ 抖音 / 小红书 / 淘宝天猫 / 京东链接（支持短链与 App 分享链接）'),
        discoverQuery: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .optional()
          .describe('可选，先按关键词免登录发现 B 站高价值评测/避坑候选视频并给出采集价值评分与建议请求次数；与 url 二选一'),
        discoverOrder: z
          .enum(['smart', 'comments', 'pubdate', 'click', 'totalrank'])
          .optional()
          .describe('discoverQuery 模式下的排序方式：smart（默认按采集价值分）/ comments / pubdate / click / totalrank'),
        maxComments: z
          .number()
          .int()
          .min(10)
          .max(500)
          .optional()
          .describe('最多抓取评论条数（10~500，默认 80；UP 主主页模式下自动折算为 1~30 条投稿）'),
        includeReplies: z.boolean().optional().describe('是否一并抓取楼中楼回复，默认 true'),
        sortMode: z
          .enum(['hot', 'latest'])
          .optional()
          .describe('评论排序模式：hot（默认抓父热评+高赞楼中楼）或 latest（按最新时间）'),
        maxParentPages: z
          .number()
          .int()
          .min(1)
          .max(25)
          .optional()
          .describe('父评最多翻页数（1~25），用于精准控制请求次数'),
        maxReplyRoots: z
          .number()
          .int()
          .min(0)
          .max(30)
          .optional()
          .describe('最多挑前多少条高热度父评展开楼中楼（0~30）'),
        maxReplyPagesPerRoot: z
          .number()
          .int()
          .min(1)
          .max(5)
          .optional()
          .describe('每条父评下最多抓取的楼中楼页数（1~5）'),
        maxTotalRequests: z
          .number()
          .int()
          .min(1)
          .max(80)
          .optional()
          .describe('单次抓取硬性请求总次数上限（1~80），防止过度请求触发风控'),
        xhsMode: z
          .enum(['safe_note_only', 'guarded_comments'])
          .optional()
          .describe(
            '可选，小红书防风控模式：safe_note_only（默认零登录仅提正文图文，0 封号风险）或 guarded_comments（受限抓≤60条并带 6h 冷却熔断）'
          ),
        ecomMode: z
          .enum(['safe_probe', 'guarded_comments'])
          .optional()
          .describe(
            '可选，淘宝/天猫/京东防风控模式：safe_probe（默认轻量探测，无高危 Cookie 强抓）或 guarded_comments（受限隔离小号/浏览器抓包，遇验证即停冷却）'
          ),
        reviewFilter: z
          .enum(['all_hot', 'negative', 'append', 'with_media'])
          .optional()
          .describe(
            '可选，电商评价过滤维度：all_hot（全部热评，默认）/ negative（差评痛点）/ append（追评长测）/ with_media（带图实拍）'
          )
      }
    },
    async (args) =>
      runSafe(async () => {
        const nowMs = Date.now()
        const recordId = args.recordId?.trim() || undefined
        const url = args.url?.trim() || undefined
        const discoverQuery = args.discoverQuery?.trim() || undefined

        if (!recordId && !url && !discoverQuery) {
          throw new Error('请至少提供 recordId（已保存记录 ID）、url（目标链接）或 discoverQuery（B站视频发现关键词）之一')
        }

        if (recordId) {
          return readLocalRecordPayload({
            client,
            recordId,
            nowMs,
            platformLabels: SOCIAL_PLATFORM_LABELS,
            clipText: clipCommentText,
            extractNoteExtras
          })
        }

        if (discoverQuery) {
          const res = await client.requestJson<DiscoverSocialVideosResult>('POST', '/comments/discover', {
            query: discoverQuery,
            ...(args.discoverOrder ? { order: args.discoverOrder } : {})
          })
          const items = (res.items ?? []).map((item) => ({
            platform: item.platform,
            contentId: item.contentId,
            ...(item.bvid ? { bvid: item.bvid } : {}),
            title: item.title,
            url: item.url,
            author: item.author ?? null,
            ...(item.duration ? { duration: item.duration } : {}),
            playCount: item.playCount,
            commentCount: item.commentCount,
            favoriteCount: item.favoriteCount,
            discussionRatePct: item.discussionRatePct,
            ...formatPublishedTimeFields(item.publishedAt, nowMs),
            advisory: {
              score: item.advisory.score,
              tier: item.advisory.tier,
              contentKindLabel: item.advisory.contentKindLabel,
              poolLabel: item.advisory.poolLabel,
              commercialSuspect: item.advisory.commercialSuspect,
              reason: item.advisory.reason,
              suggestedBudget: item.advisory.suggestedBudget
            }
          }))

          return {
            serverTime: currentServerTime(nowMs),
            mode: 'discover',
            ok: res.ok,
            query: res.query ?? discoverQuery,
            order: res.order ?? args.discoverOrder ?? 'smart',
            totalMatched: res.totalMatched ?? items.length,
            recommendedCount:
              res.recommendedCount ?? items.filter((item) => item.advisory.tier === 'recommended').length,
            fetchStrategy: res.fetchStrategy,
            warnings: res.warnings ?? [],
            ...(res.error ? { error: res.error } : {}),
            items
          }
        }

        const targetUrl = url!
        if (BILIBILI_SPACE_RE.test(targetUrl)) {
          const feed = await client.requestJson<BilibiliCreatorFeedResult>(
            'POST',
            '/comments/creator',
            {
              url: targetUrl,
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
          url: targetUrl,
          maxComments: args.maxComments ?? 80,
          includeReplies: args.includeReplies ?? true,
          ...(args.sortMode ? { sortMode: args.sortMode } : {}),
          ...(args.maxParentPages !== undefined ? { maxParentPages: args.maxParentPages } : {}),
          ...(args.maxReplyRoots !== undefined ? { maxReplyRoots: args.maxReplyRoots } : {}),
          ...(args.maxReplyPagesPerRoot !== undefined
            ? { maxReplyPagesPerRoot: args.maxReplyPagesPerRoot }
            : {}),
          ...(args.maxTotalRequests !== undefined ? { maxTotalRequests: args.maxTotalRequests } : {}),
          ...(args.xhsMode ? { xhsMode: args.xhsMode } : {}),
          ...(args.ecomMode ? { ecomMode: args.ecomMode } : {}),
          ...(args.reviewFilter ? { reviewFilter: args.reviewFilter } : {})
        })
        const platform = res.content?.platform ?? 'other'
        const platformLabel = SOCIAL_PLATFORM_LABELS[platform] ?? platform
        const contentTimeFields = formatPublishedTimeFields(res.content?.publishedAt ?? null, nowMs)
        const {
          comments: topComments,
          topParentComments,
          topSubReplies
        } = buildCommentHighlights(res.comments ?? [], nowMs, TOP_COMMENTS_LIMIT, TOP_HIGHLIGHT_LIMIT)
        const noteExtras = extractNoteExtras(res.content?.raw)

        return {
          serverTime: currentServerTime(nowMs),
          localContentId: res.localContentId,
          platform,
          platformLabel,
          title: res.content?.title ?? '',
          author: res.content?.author ?? null,
          ...(res.content?.authorUid ? { authorUid: res.content.authorUid } : {}),
          url: res.content?.url ?? targetUrl,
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
          ...(res.fetchStats ? { fetchStats: res.fetchStats } : {}),
          warnings: res.warnings ?? [],
          ...noteExtras,
          topParentComments,
          topSubReplies,
          comments: topComments
        }
      })
  )

  server.registerTool(
    'goodnews_comment_insights',
    {
      description:
        '评论与消费评价场景自适应洞察引擎：支持三种输入模式（三选一）——① 传入 localContentId 复用刚抓好的五大平台本地评论；② 传入 url 一键抓取 B站/抖音/小红书/淘宝/京东评论并分析（支持 sortMode/ecomMode/reviewFilter 与热评预算透传）；③ 传入 rawText 直接分析用户粘贴的评价文本或 DevTools Network JSON/JSONP（零爬虫风控）。自动识别通用讨论（discussion）与消费评价（commerce）双场景，折叠水评并输出 hotVoice 高赞声量对比、topParentHot/topReplyHot、threadDebates 楼层交锋（观点或楼中楼反转/首评好评→追评翻车/追问与回应/质疑或痛点共鸣/楼中楼热议）、维度聚类、延展/宣推选题、高频提问与 markdownBrief。',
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
          .describe('可选，直接抓取 B站 / 抖音 / 小红书 / 淘宝天猫 / 京东目标评论并一键分析'),
        rawText: z
          .string()
          .trim()
          .max(120_000)
          .optional()
          .describe('可选，直接粘贴网页买家评价、追评文本或浏览器 DevTools Network 原始 JSON/JSONP（零爬虫风控）'),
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
        sceneOverride: z
          .enum(['auto', 'commerce', 'discussion'])
          .optional()
          .describe('可选，分析视角覆盖：auto（默认自动识别）/ commerce（消费评价）/ discussion（通用讨论）'),
        maxComments: z
          .number()
          .int()
          .min(10)
          .max(500)
          .optional()
          .describe('可选，url 实时抓取模式下的最多抓取评论条数（10~500）'),
        includeReplies: z.boolean().optional().describe('可选，url 实时抓取模式下是否抓取楼中楼回复'),
        sortMode: z
          .enum(['hot', 'latest'])
          .optional()
          .describe('可选，url 实时抓取模式下的评论排序：hot（默认热评）或 latest（最新）'),
        ecomMode: z
          .enum(['safe_probe', 'guarded_comments'])
          .optional()
          .describe('可选，url 为淘宝/京东时的抓取模式：safe_probe（默认）或 guarded_comments（小号/受限抓包）'),
        reviewFilter: z
          .enum(['all_hot', 'negative', 'append', 'with_media'])
          .optional()
          .describe('可选，url 为淘宝/京东时的评价筛选：all_hot / negative / append / with_media'),
        maxParentPages: z
          .number()
          .int()
          .min(1)
          .max(25)
          .optional()
          .describe('可选，url 实时抓取模式下的父评最大翻页数（1~25）'),
        maxReplyRoots: z
          .number()
          .int()
          .min(0)
          .max(30)
          .optional()
          .describe('可选，url 实时抓取模式下最多展开楼中楼的父评条数（0~30）'),
        maxReplyPagesPerRoot: z
          .number()
          .int()
          .min(1)
          .max(5)
          .optional()
          .describe('可选，每条父评下最多抓取的楼中楼页数（1~5）')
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
          ...(args.sceneOverride ? { sceneOverride: args.sceneOverride } : {}),
          ...(args.maxComments !== undefined ? { maxComments: args.maxComments } : {}),
          ...(args.includeReplies !== undefined ? { includeReplies: args.includeReplies } : {}),
          ...(args.sortMode ? { sortMode: args.sortMode } : {}),
          ...(args.ecomMode ? { ecomMode: args.ecomMode } : {}),
          ...(args.reviewFilter ? { reviewFilter: args.reviewFilter } : {}),
          ...(args.maxParentPages !== undefined ? { maxParentPages: args.maxParentPages } : {}),
          ...(args.maxReplyRoots !== undefined ? { maxReplyRoots: args.maxReplyRoots } : {}),
          ...(args.maxReplyPagesPerRoot !== undefined
            ? { maxReplyPagesPerRoot: args.maxReplyPagesPerRoot }
            : {})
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
