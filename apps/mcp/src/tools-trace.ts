import type {
  AuthorHistoryItem,
  AuthorHistoryPlatform,
  AuthorHistoryResult,
  IntelTraceEdge,
  LocalDownloadedImage,
  ReadSourceComment,
  SourceReputationEntry,
  SourceReputationListResult,
  TraceEvidenceNode,
  TraceKeyFinding,
  TraceSourceResult,
  TraceStance
} from '@goodnews/contracts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { GoodNewsClient } from './client.js'
import {
  buildSourceCitation,
  currentServerTime,
  formatLocalTime,
  formatPublishedTimeFields,
  formatReadSourceComment
} from './formatters.js'
import { downloadImagesForSourceItem, validateSafeImageDir } from './media-download.js'

export type RunSafeFn = (fn: () => Promise<unknown>) => Promise<{
  isError?: boolean
  content: Array<{ type: 'text'; text: string }>
}>

const AUTHOR_PLATFORM_META: Record<AuthorHistoryPlatform, { platform: string; source: string }> = {
  x: { platform: 'X (Twitter)', source: 'X · 作者历史' },
  github: { platform: 'GitHub', source: 'GitHub · 作者历史' },
  v2ex: { platform: 'V2EX', source: 'V2EX · 作者历史' },
  reddit: { platform: 'Reddit', source: 'Reddit · 作者历史' }
}

type PrioritizedTraceImage = {
  url: string
  source: 'post' | 'comment' | 'linked'
  author: string | null
  nodeId: string
  stance: TraceStance
}

type TraceDownloadedImage = LocalDownloadedImage & {
  nodeId?: string
  stance?: TraceStance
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

function deriveHostLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '') || rawUrl.slice(0, 60)
  } catch {
    return rawUrl.slice(0, 60) || '未知来源'
  }
}

function formatAuthorLabel(
  kindOrPlatform: string,
  author: string | null | undefined
): string | null {
  const clean = author?.trim()
  if (!clean) return null
  const lower = kindOrPlatform.toLowerCase()
  if (lower === 'x' || lower === 'x (twitter)' || lower === 'twitter') {
    return `@${clean.replace(/^@+/, '')}`
  }
  return clean
}

function formatTraceEdge(edge: IntelTraceEdge, nowMs: number) {
  const timeFields = formatPublishedTimeFields(edge.publishedAt, nowMs)
  const host = deriveHostLabel(edge.childUrl || edge.rootUrl)
  const source = `溯源图谱 · ${host}`
  return {
    ...edge,
    ...timeFields,
    createdTime: formatLocalTime(edge.createdAt) ?? edge.createdAt,
    updatedTime: formatLocalTime(edge.updatedAt) ?? edge.updatedAt,
    sourceCitation: buildSourceCitation({
      platform: '溯源图谱',
      source,
      author: edge.author,
      publishedTime: timeFields.publishedTime,
      nowMs
    })
  }
}

function formatAuthorHistoryItem(item: AuthorHistoryItem, nowMs: number) {
  const meta = AUTHOR_PLATFORM_META[item.platform]
  const authorLabel = formatAuthorLabel(item.platform, item.author)
  const timeFields = formatPublishedTimeFields(item.publishedAt, nowMs)
  const formattedExpanded = item.expandedDetail
    ? {
        ...item.expandedDetail,
        comments: (item.expandedDetail.comments ?? [])
          .slice(0, 30)
          .map((c) => formatReadSourceComment(c, nowMs))
      }
    : undefined

  return {
    ...item,
    platformLabel: meta.platform,
    source: meta.source,
    ...timeFields,
    sourceCitation: buildSourceCitation({
      platform: meta.platform,
      source: meta.source,
      author: authorLabel,
      publishedTime: timeFields.publishedTime,
      nowMs
    }),
    ...(formattedExpanded ? { expandedDetail: formattedExpanded } : {})
  }
}

function formatTraceNode(node: TraceEvidenceNode, nowMs: number) {
  const timeFields = formatPublishedTimeFields(node.publishedAt, nowMs)
  const authorLabel = formatAuthorLabel(node.kind || node.platform, node.author)
  const formattedComments = node.topComments?.map((c) => formatReadSourceComment(c, nowMs))
  return {
    ...node,
    ...timeFields,
    sourceCitation: buildSourceCitation({
      platform: node.platform,
      source: node.source,
      author: authorLabel,
      publishedTime: timeFields.publishedTime,
      nowMs
    }),
    ...(formattedComments && formattedComments.length > 0 ? { topComments: formattedComments } : {})
  }
}

function formatTraceKeyFinding(
  finding: TraceKeyFinding,
  nodeById: Map<string, TraceEvidenceNode>,
  nowMs: number
) {
  const matchedNode = nodeById.get(finding.nodeId)
  const timeFields = formatPublishedTimeFields(
    finding.publishedAt ?? matchedNode?.publishedAt ?? null,
    nowMs
  )
  const platform = matchedNode?.platform || 'Web'
  const source = matchedNode?.source || deriveHostLabel(finding.url)
  const authorLabel = formatAuthorLabel(
    matchedNode?.kind || platform,
    finding.author ?? matchedNode?.author
  )
  return {
    ...finding,
    ...timeFields,
    sourceCitation: buildSourceCitation({
      platform,
      source,
      author: authorLabel,
      publishedTime: timeFields.publishedTime,
      nowMs
    })
  }
}

async function downloadAuthorHistoryImages(
  client: GoodNewsClient,
  items: AuthorHistoryItem[],
  options: { imageDir?: string; maxImages?: number }
): Promise<{
  localImages?: LocalDownloadedImage[]
  imageDownloadWarnings?: string[]
}> {
  const postImages: string[] = []
  const seenImages = new Set<string>()
  const commentsWithImages: ReadSourceComment[] = []

  const pushPostImage = (url: string): void => {
    const trimmed = url.trim()
    if (!trimmed || seenImages.has(trimmed)) return
    seenImages.add(trimmed)
    postImages.push(trimmed)
  }

  for (const item of items) {
    for (const url of item.images ?? []) pushPostImage(url)
    for (const url of item.expandedDetail?.images ?? []) pushPostImage(url)
    for (const c of item.expandedDetail?.comments ?? []) {
      if (c.images && c.images.length > 0) commentsWithImages.push(c)
    }
  }

  if (postImages.length === 0 && commentsWithImages.length === 0) return {}

  try {
    const mediaBundle = await downloadImagesForSourceItem(
      client,
      { images: postImages, comments: commentsWithImages },
      {
        ...(options.imageDir ? { imageDir: options.imageDir } : {}),
        maxImages: options.maxImages ?? 6,
        filePrefix: 'gn-ah'
      }
    )
    return {
      ...(mediaBundle.localImages.length > 0 ? { localImages: mediaBundle.localImages } : {}),
      ...(mediaBundle.imageDownloadWarnings.length > 0
        ? { imageDownloadWarnings: mediaBundle.imageDownloadWarnings }
        : {})
    }
  } catch (err) {
    return {
      imageDownloadWarnings: [
        `作者历史图片批量落盘异常（正文与评论已完整保留）：${err instanceof Error ? err.message : String(err)}`
      ]
    }
  }
}

function collectPrioritizedTraceImages(
  nodes: TraceEvidenceNode[],
  maxImages: number
): PrioritizedTraceImage[] {
  const limit = Math.min(12, Math.max(1, Math.floor(maxImages)))
  const out: PrioritizedTraceImage[] = []
  const seen = new Set<string>()

  const pushRef = (ref: PrioritizedTraceImage): void => {
    if (out.length >= limit) return
    const url = ref.url.trim()
    if (!url || seen.has(url)) return
    seen.add(url)
    out.push({ ...ref, url })
  }

  const pushNodeMedia = (
    node: TraceEvidenceNode,
    postSource: 'post' | 'linked',
    onlyContradictComments = false
  ): void => {
    if (!onlyContradictComments) {
      for (const url of node.images ?? []) {
        pushRef({
          url,
          source: postSource,
          author: node.author,
          nodeId: node.id,
          stance: node.stance
        })
      }
    }
    for (const c of node.topComments ?? []) {
      if (onlyContradictComments && c.stance !== 'contradicts') continue
      for (const url of c.images ?? []) {
        pushRef({
          url,
          source: 'comment',
          author: c.author ?? node.author,
          nodeId: node.id,
          stance: c.stance ?? node.stance
        })
      }
    }
  }

  const byScoreDesc = (a: TraceEvidenceNode, b: TraceEvidenceNode) => b.signalScore - a.signalScore

  // 1. 优先落盘辟谣 / 反证节点与反证评论截图
  const contradictNodes = nodes.filter((n) => n.stance === 'contradicts').sort(byScoreDesc)
  for (const node of contradictNodes) {
    pushNodeMedia(node, node.relation === 'root' || node.depth === 0 ? 'post' : 'linked')
  }
  for (const node of nodes) {
    pushNodeMedia(node, 'linked', true)
  }

  // 2. 其次落盘原帖（root）节点与主帖高信号评论附图
  const rootNodes = nodes.filter((n) => n.relation === 'root' || n.depth === 0)
  for (const node of rootNodes) {
    pushNodeMedia(node, 'post')
  }

  // 3. 最后按信号分降序补充其余分支节点证据图
  const otherNodes = nodes
    .filter((n) => n.stance !== 'contradicts' && n.relation !== 'root' && n.depth > 0)
    .sort(byScoreDesc)
  for (const node of otherNodes) {
    pushNodeMedia(node, 'linked')
  }

  return out
}

async function downloadTraceImages(
  client: GoodNewsClient,
  nodes: TraceEvidenceNode[],
  options: { imageDir?: string; maxImages?: number }
): Promise<{
  localImages?: TraceDownloadedImage[]
  imageDownloadWarnings?: string[]
}> {
  const limit = options.maxImages ?? 6
  const prioritized = collectPrioritizedTraceImages(nodes, limit)
  if (prioritized.length === 0) return {}

  const metaByUrl = new Map<string, PrioritizedTraceImage>(prioritized.map((ref) => [ref.url, ref]))

  try {
    const mediaBundle = await downloadImagesForSourceItem(
      client,
      { images: prioritized.map((ref) => ref.url) },
      {
        ...(options.imageDir ? { imageDir: options.imageDir } : {}),
        maxImages: prioritized.length,
        filePrefix: 'gn-trace'
      }
    )
    const enrichedImages: TraceDownloadedImage[] = mediaBundle.localImages.map((img) => {
      const meta = metaByUrl.get(img.url)
      if (!meta) return img
      return {
        ...img,
        source: meta.source,
        ...(meta.author !== undefined ? { author: meta.author } : {}),
        nodeId: meta.nodeId,
        stance: meta.stance
      }
    })
    return {
      ...(enrichedImages.length > 0 ? { localImages: enrichedImages } : {}),
      ...(mediaBundle.imageDownloadWarnings.length > 0
        ? { imageDownloadWarnings: mediaBundle.imageDownloadWarnings }
        : {})
    }
  } catch (err) {
    return {
      imageDownloadWarnings: [
        `溯源证据图批量落盘异常（证据树与结论已完整保留）：${err instanceof Error ? err.message : String(err)}`
      ]
    }
  }
}

function formatReputationEntry(entry: SourceReputationEntry) {
  return {
    ...entry,
    lastSeenTime: formatLocalTime(entry.lastSeenAt)
  }
}

/** 注册博主历史深挖、多跳溯源证据图、历史防坑图谱与信源信誉账本查询工具（4 个 MCP 工具，总计 16 个工具）。 */
export function registerTraceTools(
  server: McpServer,
  client: GoodNewsClient,
  runSafe: RunSafeFn
): void {
  server.registerTool(
    'goodnews_author_history',
    {
      description:
        '免登录深挖指定博主/作者在 X / GitHub / V2EX / Reddit 的历史发帖与近期动态（支持关键词过滤、时间窗筛选、可选展开 Top 帖子正文与高信号评论，并自动附带历史防坑/辟谣告警 priorTraceWarnings）。每条记录均带精确发布日期与三要素 sourceCitation；支持 downloadImages=true + imageDir 安全落盘关键附图。',
      inputSchema: {
        platform: z
          .enum(['x', 'github', 'v2ex', 'reddit'])
          .optional()
          .describe('目标平台（x / github / v2ex / reddit），默认 x'),
        author: z
          .string()
          .min(1)
          .max(100)
          .describe('博主/作者用户名或 handle（如 dotey / torvalds，可不带 @）'),
        q: z.string().max(200).optional().describe('可选关键词过滤（仅保留相关历史帖子）'),
        timeRange: z
          .enum(['7d', '30d', '90d', 'all'])
          .optional()
          .describe('回溯时间窗（7d / 30d / 90d / all）'),
        limit: z.number().int().min(1).max(50).optional().describe('返回条数上限（1~50）'),
        includeReplies: z.boolean().optional().describe('是否包含回复帖，默认 false'),
        includeRetweets: z.boolean().optional().describe('是否包含转推/转发，默认 false'),
        expandTopComments: z
          .number()
          .int()
          .min(0)
          .max(4)
          .optional()
          .describe('对前 N 条命中帖子展开深读正文与高信号评论（0~4）'),
        downloadImages: z
          .boolean()
          .optional()
          .describe('是否经后端安全图床缓存落盘关键帖子与展开评论附图，默认 false'),
        imageDir: z
          .string()
          .min(1)
          .max(500)
          .optional()
          .describe('downloadImages=true 时的绝对落盘目录（如当前会话 Artifact 目录）'),
        maxImages: z
          .number()
          .int()
          .min(1)
          .max(12)
          .optional()
          .describe('downloadImages=true 时最多下载的图片张数（1~12，默认 6）')
      }
    },
    async (args) =>
      runSafe(async () => {
        const validatedDir =
          args.downloadImages && args.imageDir ? validateSafeImageDir(args.imageDir) : undefined
        const res = await client.requestJson<AuthorHistoryResult>('POST', '/intel/author-history', {
          platform: args.platform ?? 'x',
          author: args.author,
          ...(args.q ? { q: args.q } : {}),
          ...(args.timeRange ? { timeRange: args.timeRange } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
          ...(args.includeReplies !== undefined ? { includeReplies: args.includeReplies } : {}),
          ...(args.includeRetweets !== undefined ? { includeRetweets: args.includeRetweets } : {}),
          ...(args.expandTopComments !== undefined
            ? { expandTopComments: args.expandTopComments }
            : {})
        })

        const nowMs = Date.now()
        const formattedItems = (res.items ?? []).map((item) => formatAuthorHistoryItem(item, nowMs))
        const formattedWarnings = res.priorTraceWarnings?.map((edge) =>
          formatTraceEdge(edge, nowMs)
        )
        const mediaExtra =
          args.downloadImages && res.ok
            ? await downloadAuthorHistoryImages(client, res.items ?? [], {
                imageDir: validatedDir,
                maxImages: args.maxImages
              })
            : {}

        return {
          serverTime: currentServerTime(nowMs),
          ...res,
          items: formattedItems,
          ...(formattedWarnings && formattedWarnings.length > 0
            ? { priorTraceWarnings: formattedWarnings }
            : {}),
          ...mediaExtra
        }
      })
  )

  server.registerTool(
    'goodnews_trace',
    {
      description:
        '围绕单条爆料/原帖 URL 执行多跳溯源与交叉验真（自动追查父帖、引用原帖、评论区关键分支、评论内实证外链与作者历史发帖），按信号与立场自动归类 supports / contradicts / context 证据节点并输出高注意力风险摘要与 keyFindings。每个节点与关键结论均带精确日期与 sourceCitation；downloadImages=true 时按反证（contradicts）截图优先、原帖与分支其次的顺序安全落盘。',
      inputSchema: {
        url: z.string().url().describe('待溯源验真的目标原帖或网页 URL'),
        focusQuery: z
          .string()
          .max(200)
          .optional()
          .describe('聚焦核查的争议点或关键词（用于提高相关分支与作者历史召回权重）'),
        maxDepth: z
          .number()
          .int()
          .min(1)
          .max(2)
          .optional()
          .describe('最大溯源深度（1 或 2，默认 2）'),
        maxBranches: z
          .number()
          .int()
          .min(1)
          .max(8)
          .optional()
          .describe('最多展开的外部/父帖/评论分支预算（1~8）'),
        includeParent: z.boolean().optional().describe('是否向上追查父帖与引用原帖'),
        includeCommentLinks: z.boolean().optional().describe('是否跟进高信号评论中附带的实证外链'),
        expandCommentBranches: z
          .number()
          .int()
          .min(0)
          .max(3)
          .optional()
          .describe('最多展开深读的争议/高赞子评论分支数（0~3）'),
        includeAuthorHistory: z
          .boolean()
          .optional()
          .describe('是否同步拉取作者近期历史发帖做背景交叉验证'),
        authorHistoryLimit: z
          .number()
          .int()
          .min(5)
          .max(30)
          .optional()
          .describe('作者历史扫描条数上限（5~30）'),
        saveEdges: z.boolean().optional().describe('是否将本次溯源关系边持久化沉淀至本地溯源图谱'),
        downloadImages: z
          .boolean()
          .optional()
          .describe('是否优先落盘反证（contradicts）及核心节点证据截图，默认 false'),
        imageDir: z
          .string()
          .min(1)
          .max(500)
          .optional()
          .describe('downloadImages=true 时的绝对落盘目录（如当前会话 Artifact 目录）'),
        maxImages: z
          .number()
          .int()
          .min(1)
          .max(12)
          .optional()
          .describe('downloadImages=true 时最多下载的证据图张数（1~12，默认 6）')
      }
    },
    async (args) =>
      runSafe(async () => {
        const validatedDir =
          args.downloadImages && args.imageDir ? validateSafeImageDir(args.imageDir) : undefined
        const res = await client.requestJson<TraceSourceResult>('POST', '/intel/trace', {
          url: args.url,
          ...(args.focusQuery ? { focusQuery: args.focusQuery } : {}),
          ...(args.maxDepth !== undefined ? { maxDepth: args.maxDepth } : {}),
          ...(args.maxBranches !== undefined ? { maxBranches: args.maxBranches } : {}),
          ...(args.includeParent !== undefined ? { includeParent: args.includeParent } : {}),
          ...(args.includeCommentLinks !== undefined
            ? { includeCommentLinks: args.includeCommentLinks }
            : {}),
          ...(args.expandCommentBranches !== undefined
            ? { expandCommentBranches: args.expandCommentBranches }
            : {}),
          ...(args.includeAuthorHistory !== undefined
            ? { includeAuthorHistory: args.includeAuthorHistory }
            : {}),
          ...(args.authorHistoryLimit !== undefined
            ? { authorHistoryLimit: args.authorHistoryLimit }
            : {}),
          ...(args.saveEdges !== undefined ? { saveEdges: args.saveEdges } : {})
        })

        const nowMs = Date.now()
        const rawNodes = res.nodes ?? []
        const nodeById = new Map<string, TraceEvidenceNode>(rawNodes.map((n) => [n.id, n]))
        const formattedNodes = rawNodes.map((node) => formatTraceNode(node, nowMs))
        const formattedKeyFindings = (res.summary?.keyFindings ?? []).map((finding) =>
          formatTraceKeyFinding(finding, nodeById, nowMs)
        )
        const formattedEdges = (res.edges ?? []).map((edge) => formatTraceEdge(edge, nowMs))
        const formattedPriorWarnings = (res.priorWarnings ?? []).map((edge) =>
          formatTraceEdge(edge, nowMs)
        )
        const mediaExtra =
          args.downloadImages && res.ok
            ? await downloadTraceImages(client, rawNodes, {
                imageDir: validatedDir,
                maxImages: args.maxImages
              })
            : {}

        return {
          serverTime: currentServerTime(nowMs),
          ...res,
          ...(res.summary
            ? {
                summary: {
                  ...res.summary,
                  keyFindings: formattedKeyFindings
                }
              }
            : {}),
          nodes: formattedNodes,
          edges: formattedEdges,
          priorWarnings: formattedPriorWarnings,
          ...mediaExtra
        }
      })
  )

  server.registerTool(
    'goodnews_trace_history',
    {
      description:
        '秒查本地持久化的历史溯源关系图谱（支持按原帖/子链 URL、博主 handle 或 sessionId 检索），快速召回针对该链接或博主沉淀过的辟谣、反证（contradicts）与溯源证据边，附带精确时间与 sourceCitation。',
      inputSchema: {
        url: z.string().max(1000).optional().describe('按原帖或子证据 URL 查询历史溯源边'),
        author: z
          .string()
          .max(100)
          .optional()
          .describe('按作者/博主 handle 查询历史防坑与溯源记录（可不带 @）'),
        sessionId: z.string().max(100).optional().describe('按单次溯源会话 sessionId 查询'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe('返回条数上限（1~100，默认 30）')
      }
    },
    async (args) =>
      runSafe(async () => {
        const qs = buildQueryString({
          url: args.url,
          author: args.author?.replace(/^@+/, ''),
          sessionId: args.sessionId,
          limit: args.limit
        })
        const res = await client.requestJson<{ items: IntelTraceEdge[] }>(
          'GET',
          `/intel/trace-edges${qs}`
        )
        const nowMs = Date.now()
        const items = (res.items ?? []).map((edge) => formatTraceEdge(edge, nowMs))
        return {
          serverTime: currentServerTime(nowMs),
          totalReturned: items.length,
          contradictCount: items.filter((e) => e.stance === 'contradicts').length,
          items
        }
      })
  )

  server.registerTool(
    'goodnews_source_reputation',
    {
      description:
        '查询 GoodNews 本地沉淀的作者与独立域名信誉账本（汇总历次溯源验真的佐证 supports 与反驳 contradicts 统计），快速识别已知高可信（trusted）或多次翻车/误导预警（caution）的作者与域名，附带格式化后的 lastSeenTime 与 serverTime。',
      inputSchema: {
        author: z
          .string()
          .max(120)
          .optional()
          .describe('按作者/博主用户名或 handle 查询信誉记录（可不带 @）'),
        domain: z
          .string()
          .max(200)
          .optional()
          .describe('按独立域名查询信誉记录（如 example.com）'),
        url: z
          .string()
          .max(1000)
          .optional()
          .describe('按目标链接反查关联作者或域名的信誉记录'),
        tier: z
          .enum(['trusted', 'neutral', 'caution'])
          .optional()
          .describe('按信誉分级筛选：trusted（高可信）/ neutral（中性）/ caution（风险预警）'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe('返回条数上限（1~100，默认 30）')
      }
    },
    async (args) =>
      runSafe(async () => {
        const qs = buildQueryString({
          author: args.author?.replace(/^@+/, '').trim(),
          domain: args.domain?.trim(),
          url: args.url?.trim(),
          tier: args.tier,
          limit: args.limit
        })
        const res = await client.requestJson<SourceReputationListResult>(
          'GET',
          `/intel/reputation${qs}`
        )
        const nowMs = Date.now()
        const items = (res.items ?? []).map(formatReputationEntry)
        const summary = res.summary ?? {
          totalTracked: items.length,
          cautionCount: items.filter((item) => item.tier === 'caution').length,
          trustedCount: items.filter((item) => item.tier === 'trusted').length
        }
        return {
          serverTime: currentServerTime(nowMs),
          totalReturned: items.length,
          summary,
          items
        }
      })
  )
}
