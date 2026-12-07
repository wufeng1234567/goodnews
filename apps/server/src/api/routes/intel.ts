import { createReadStream } from 'node:fs'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  authorHistoryInputSchema,
  cacheImagesInputSchema,
  createIntelFeedbackSchema,
  intelFeedbackStatusSchema,
  querySourceReputationSchema,
  queryTraceEdgesSchema,
  readSourceInputSchema,
  readSourcesBatchInputSchema,
  readXTweetInputSchema,
  searchIntelMemorySchema,
  traceSourceInputSchema,
  updateIntelFeedbackSchema,
  type AuthorHistoryResult,
  type CacheImagesResult,
  type IntelMemoryItem,
  type IntelTraceEdge,
  type ReadSourceResult,
  type ReadSourcesBatchResult,
  type ReadXTweetResult,
  type SourceReputationListResult,
  type TraceSourceResult
} from '@goodnews/contracts'
import { isSafePublicHttpUrl } from '../../agent/local-web-tools.js'
import { fetchAuthorHistory } from '../../services/intel/author-history.js'
import type { IntelFeedbackService } from '../../services/intel/feedback-service.js'
import {
  isValidCacheFileName,
  type IntelMediaCache
} from '../../services/intel/media-cache.js'
import { querySourceReputation } from '../../services/intel/reputation.js'
import { readSourcesBatch, readSourceUrl } from '../../services/intel/source-reader.js'
import { traceSourceUrl } from '../../services/intel/trace-engine.js'
import { fetchPublicXTweetDetail, parseXTweetUrl } from '../../services/x-public/fxembed.js'

const listQuerySchema = z.object({
  status: intelFeedbackStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional()
})

function archiveReadResultWithLinks(
  feedbackService: IntelFeedbackService,
  res: ReadSourceResult
): void {
  if (!res.ok) return
  feedbackService.memoryStore.upsertFromReadResult(res)
  for (const linked of res.linkedSources ?? []) {
    if (!linked.ok || !linked.url) continue
    feedbackService.memoryStore.upsertDoc({
      url: linked.url,
      platform: linked.kind || linked.platform,
      source: linked.source || linked.platform,
      author: linked.author,
      title: linked.title || linked.source || linked.url,
      content: linked.content,
      publishedAt: linked.publishedAt
    })
  }
}

const mediaProxyQuerySchema = z.object({
  url: z.string().trim().min(1).max(1500)
})

function isCrossSiteBrowserFetch(secFetchSite: unknown): boolean {
  if (typeof secFetchSite !== 'string' || !secFetchSite.trim()) return false
  const site = secFetchSite.trim().toLowerCase()
  return site !== 'same-origin' && site !== 'same-site' && site !== 'none'
}

function sendHardenedImageStream(
  reply: FastifyReply,
  filePath: string,
  mime: string,
  cacheControl: string
) {
  reply.header('content-type', mime)
  reply.header('x-content-type-options', 'nosniff')
  reply.header('content-security-policy', "default-src 'none'; sandbox")
  reply.header('cross-origin-resource-policy', 'same-site')
  reply.header('cache-control', cacheControl)
  return reply.send(createReadStream(filePath))
}

export async function intelRoutes(
  app: FastifyInstance,
  feedbackService: IntelFeedbackService,
  mediaCache?: IntelMediaCache
): Promise<void> {
  app.post('/intel/read-x-tweet', async (request): Promise<ReadXTweetResult> => {
    const body = readXTweetInputSchema.parse(request.body ?? {})
    const parsed = parseXTweetUrl(body.url)
    if (!parsed) {
      throw Object.assign(
        new Error('请提供有效的 X / Twitter 推文链接（例如 https://x.com/user/status/123456）'),
        { code: 'INVALID_ARGUMENT', statusCode: 400 }
      )
    }

    const detail = await fetchPublicXTweetDetail(body.url).catch(() => null)
    if (!detail) {
      return {
        ok: false,
        url: body.url,
        author: parsed.handle,
        title: null,
        publishedAt: null,
        metrics: {},
        content: null,
        links: [],
        error: '未能从免登录公共镜像拉取该推文内容（可能已被删除或作者受限）'
      }
    }

    feedbackService.syncTweetMetrics(parsed.tweetId, detail.metrics)

    return {
      ok: true,
      url: detail.url,
      author: detail.author ?? parsed.handle,
      title: detail.title,
      publishedAt: detail.publishedAt,
      metrics: detail.metrics,
      content: detail.content || null,
      ...(detail.images.length > 0 ? { images: detail.images } : {}),
      ...(detail.parentUrl ? { parentUrl: detail.parentUrl } : {}),
      ...(detail.quotedUrl ? { quotedUrl: detail.quotedUrl } : {}),
      ...(detail.collapsedLowSignalCount !== undefined && detail.collapsedLowSignalCount > 0
        ? { collapsedLowSignalCount: detail.collapsedLowSignalCount }
        : {}),
      ...(detail.comments.length > 0 ? { comments: detail.comments } : {}),
      links: detail.links
    }
  })

  app.post('/intel/read-source', async (request): Promise<ReadSourceResult> => {
    const body = readSourceInputSchema.parse(request.body ?? {})
    const res = await readSourceUrl(body.url, {
      ...(body.followLinks !== undefined ? { followLinks: body.followLinks } : {}),
      ...(body.maxFollowLinks !== undefined ? { maxFollowLinks: body.maxFollowLinks } : {}),
      onSyncTweetMetrics: (tweetId, metrics) => feedbackService.syncTweetMetrics(tweetId, metrics)
    })
    archiveReadResultWithLinks(feedbackService, res)
    return res
  })

  app.post('/intel/read-sources', async (request): Promise<ReadSourcesBatchResult> => {
    const body = readSourcesBatchInputSchema.parse(request.body ?? {})
    const items = await readSourcesBatch(body.urls, {
      ...(body.followLinks !== undefined ? { followLinks: body.followLinks } : {}),
      ...(body.maxFollowLinks !== undefined ? { maxFollowLinks: body.maxFollowLinks } : {}),
      onSyncTweetMetrics: (tweetId, metrics) => feedbackService.syncTweetMetrics(tweetId, metrics)
    })
    for (const item of items) {
      archiveReadResultWithLinks(feedbackService, item)
    }
    return { items }
  })

  app.post('/intel/author-history', async (request): Promise<AuthorHistoryResult> => {
    const body = authorHistoryInputSchema.parse(request.body ?? {})
    return fetchAuthorHistory(body, {
      db: feedbackService.getDb(),
      traceStore: feedbackService.traceStore
    })
  })

  app.post('/intel/trace', async (request): Promise<TraceSourceResult> => {
    const body = traceSourceInputSchema.parse(request.body ?? {})
    return traceSourceUrl(body, {
      db: feedbackService.getDb(),
      memoryStore: feedbackService.memoryStore,
      traceStore: feedbackService.traceStore
    })
  })

  app.get('/intel/trace-edges', async (request): Promise<{ items: IntelTraceEdge[] }> => {
    const q = queryTraceEdgesSchema.parse(request.query ?? {})
    return {
      items: feedbackService.traceStore.query(q)
    }
  })

  app.get('/intel/reputation', async (request): Promise<SourceReputationListResult> => {
    const q = querySourceReputationSchema.parse(request.query ?? {})
    return querySourceReputation(feedbackService.getDb(), q)
  })

  app.post('/intel/cache-images', async (request, reply): Promise<CacheImagesResult> => {
    if (!mediaCache) {
      return reply.code(503).send({
        error: { code: 'MEDIA_CACHE_UNAVAILABLE', message: '本地媒体缓存服务未初始化' }
      })
    }
    const body = cacheImagesInputSchema.parse(request.body ?? {})
    const rawItems = await mediaCache.cacheImagesBatch(body.urls)
    // 不经由 HTTP 暴露服务器本地绝对磁盘路径，由客户端通过 /intel/media/:file 安全拉取字节
    const items = rawItems.map((item) => {
      const { cachePath: _omitted, ...publicItem } = item
      void _omitted
      return publicItem
    })
    return { items }
  })

  app.get('/intel/media/:file', async (request, reply) => {
    if (isCrossSiteBrowserFetch(request.headers['sec-fetch-site'])) {
      return reply.code(403).send({
        error: { code: 'FORBIDDEN', message: '拒绝跨站读取本地媒体缓存' }
      })
    }
    if (!mediaCache) {
      return reply.code(503).send({
        error: { code: 'MEDIA_CACHE_UNAVAILABLE', message: '本地媒体缓存服务未初始化' }
      })
    }
    const file = String((request.params as { file?: string }).file ?? '')
    if (!isValidCacheFileName(file)) {
      return reply.code(400).send({
        error: { code: 'INVALID_MEDIA_FILE', message: '非法媒体缓存文件名' }
      })
    }
    const resolved = mediaCache.resolveCachedFile(file)
    if (!resolved) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: '缓存图片不存在或已过期' }
      })
    }
    return sendHardenedImageStream(
      reply,
      resolved.fullPath,
      resolved.mime,
      'public, max-age=604800, immutable'
    )
  })

  app.get('/intel/media-proxy', async (request, reply) => {
    if (isCrossSiteBrowserFetch(request.headers['sec-fetch-site'])) {
      return reply.code(403).send({
        error: { code: 'FORBIDDEN', message: '拒绝跨站触发媒体代理请求' }
      })
    }
    if (!mediaCache) {
      return reply.code(503).send({
        error: { code: 'MEDIA_CACHE_UNAVAILABLE', message: '本地媒体缓存服务未初始化' }
      })
    }
    const parsed = mediaProxyQuerySchema.safeParse(request.query ?? {})
    if (!parsed.success || !isSafePublicHttpUrl(parsed.data.url)) {
      return reply.code(400).send({
        error: { code: 'INVALID_ARGUMENT', message: '仅支持代理公开公网 HTTP/HTTPS 图片链接' }
      })
    }
    const cached = await mediaCache.cacheImage(parsed.data.url)
    if (!cached.ok || !cached.cachePath || !cached.mime) {
      return reply.code(502).send({
        error: { code: 'MEDIA_PROXY_FAILED', message: cached.error || '拉取远程图片失败' }
      })
    }
    return sendHardenedImageStream(
      reply,
      cached.cachePath,
      cached.mime,
      'public, max-age=86400'
    )
  })

  app.get('/intel/memory', async (request): Promise<{ items: IntelMemoryItem[] }> => {
    const q = searchIntelMemorySchema.parse(request.query ?? {})
    return {
      items: feedbackService.memoryStore.search(q.q, {
        ...(q.platform ? { platform: q.platform } : {}),
        ...(q.limit !== undefined ? { limit: q.limit } : {})
      })
    }
  })

  app.get('/intel/diagnostics', async () => feedbackService.getDiagnostics())

  app.get('/intel/feedback', async (request) => {
    const q = listQuerySchema.parse(request.query ?? {})
    return {
      items: feedbackService.list({
        ...(q.status ? { status: q.status } : {}),
        ...(q.limit !== undefined ? { limit: q.limit } : {})
      })
    }
  })

  app.post('/intel/feedback', async (request) => {
    const body = createIntelFeedbackSchema.parse(request.body ?? {})
    return feedbackService.create(body)
  })

  app.patch('/intel/feedback/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = updateIntelFeedbackSchema.parse(request.body ?? {})
    const updated = feedbackService.update(id, body)
    if (!updated) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: '未找到对应的自我迭代反馈记录' }
      })
    }
    return updated
  })
}
