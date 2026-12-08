import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  commentInsightsInputSchema,
  commentSortModeSchema,
  discoverSocialVideosInputSchema,
  ecommerceCollectModeSchema,
  reviewFilterSchema,
  xhsCollectModeSchema
} from '@goodnews/contracts'
import type { CommentService } from '../../services/comments/service.js'
import type { JobRunner } from '../../services/comments/job-runner.js'
import type { ContentRepository } from '../../infra/db/repositories/content-repository.js'
import { discoverSocialVideos } from '../../services/comments/discover.js'
import { analyzeCommentInsights } from '../../services/comments/insights.js'

const fetchSchema = z.object({
  url: z.string().min(5).max(2_000),
  maxComments: z.number().int().min(0).max(50_000).default(30),
  includeReplies: z.boolean().default(true),
  xhsMode: xhsCollectModeSchema.optional(),
  ecomMode: ecommerceCollectModeSchema.optional(),
  reviewFilter: reviewFilterSchema.optional(),
  sortMode: commentSortModeSchema.optional(),
  maxParentPages: z.coerce.number().int().min(1).max(25).optional(),
  maxReplyRoots: z.coerce.number().int().min(0).max(30).optional(),
  maxReplyPagesPerRoot: z.coerce.number().int().min(1).max(5).optional(),
  maxTotalRequests: z.coerce.number().int().min(1).max(80).optional(),
  interactive: z.boolean().optional(),
  accountId: z.string().trim().min(1).max(80).optional()
})

const creatorSchema = z.object({
  url: z.string().trim().min(5).max(500),
  limit: z.coerce.number().int().min(1).max(30).optional(),
  keyword: z.string().trim().max(100).optional()
})

export type CommentRouteDeps = {
  comments: CommentService
  jobs: JobRunner
  contents: ContentRepository
}

export async function commentRoutes(app: FastifyInstance, deps: CommentRouteDeps): Promise<void> {
  app.post('/comments/fetch', async (request) => {
    const input = fetchSchema.parse(request.body)
    return deps.comments.fetchPreview({
      url: input.url,
      maxComments: input.maxComments === 0 ? 2_000 : input.maxComments,
      includeReplies: input.includeReplies,
      ...(input.xhsMode ? { xhsMode: input.xhsMode } : {}),
      ...(input.ecomMode ? { ecomMode: input.ecomMode } : {}),
      ...(input.reviewFilter ? { reviewFilter: input.reviewFilter } : {}),
      ...(input.sortMode ? { sortMode: input.sortMode } : {}),
      ...(input.maxParentPages !== undefined ? { maxParentPages: input.maxParentPages } : {}),
      ...(input.maxReplyRoots !== undefined ? { maxReplyRoots: input.maxReplyRoots } : {}),
      ...(input.maxReplyPagesPerRoot !== undefined
        ? { maxReplyPagesPerRoot: input.maxReplyPagesPerRoot }
        : {}),
      ...(input.maxTotalRequests !== undefined
        ? { maxTotalRequests: input.maxTotalRequests }
        : {}),
      ...(input.interactive !== undefined ? { interactive: input.interactive } : {}),
      ...(input.accountId ? { accountId: input.accountId } : {})
    })
  })

  app.post('/comments/discover', async (request) => {
    const input = discoverSocialVideosInputSchema.parse(request.body ?? {})
    const cookie = deps.comments.resolveBilibiliCookie()
    return discoverSocialVideos(input, {
      ...(cookie ? { cookie } : {}),
      signal: AbortSignal.timeout(25_000)
    })
  })

  app.post('/comments/creator', async (request) => {
    const input = creatorSchema.parse(request.body ?? {})
    return deps.comments.fetchCreatorFeed({
      url: input.url,
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
      ...(input.keyword ? { keyword: input.keyword } : {})
    })
  })

  app.post('/comments/jobs', async (request, reply) => {
    const input = fetchSchema.parse(request.body)
    const maxComments = input.maxComments === 0 ? 50_000 : input.maxComments
    const id = deps.jobs.create({
      url: input.url,
      maxComments,
      includeReplies: input.includeReplies,
      ...(input.xhsMode ? { xhsMode: input.xhsMode } : {}),
      ...(input.ecomMode ? { ecomMode: input.ecomMode } : {}),
      ...(input.reviewFilter ? { reviewFilter: input.reviewFilter } : {}),
      ...(input.sortMode ? { sortMode: input.sortMode } : {}),
      ...(input.maxParentPages !== undefined ? { maxParentPages: input.maxParentPages } : {}),
      ...(input.maxReplyRoots !== undefined ? { maxReplyRoots: input.maxReplyRoots } : {}),
      ...(input.maxReplyPagesPerRoot !== undefined
        ? { maxReplyPagesPerRoot: input.maxReplyPagesPerRoot }
        : {}),
      ...(input.maxTotalRequests !== undefined
        ? { maxTotalRequests: input.maxTotalRequests }
        : {}),
      ...(input.interactive !== undefined ? { interactive: input.interactive } : {}),
      ...(input.accountId ? { accountId: input.accountId } : {})
    })
    return reply.code(202).send({ id, status: 'queued' })
  })

  app.get('/comments/jobs/:id', async (request) => {
    const { id } = request.params as { id: string }
    const job = deps.jobs.get(id)
    if (!job) throw Object.assign(new Error('任务不存在'), { statusCode: 404 })
    return job
  })

  app.post('/comments/jobs/:id/cancel', async (request) => {
    const { id } = request.params as { id: string }
    const cancelled = deps.jobs.cancel(id)
    if (!cancelled) throw Object.assign(new Error('任务不存在或已结束'), { statusCode: 404 })
    return { id, status: 'cancelled' }
  })

  app.post('/comments/jobs/:id/resume', async (request) => {
    const { id } = request.params as { id: string }
    const resumed = deps.jobs.resume(id)
    if (!resumed) {
      throw Object.assign(new Error('任务不存在或没有可继续的断点'), { statusCode: 404 })
    }
    return { id, status: 'queued' }
  })

  app.post('/comments/insights', async (request) => {
    const input = commentInsightsInputSchema.parse(request.body ?? {})
    return analyzeCommentInsights(input, {
      comments: deps.comments,
      contents: deps.contents
    })
  })

  app.get('/comments', async (request) => {
    const { contentId, limit } = request.query as { contentId?: string; limit?: string }
    if (!contentId) throw Object.assign(new Error('缺少 contentId'), { statusCode: 400 })
    const parsedLimit = limit !== undefined && limit !== '' ? Number(limit) : 500
    const safeLimit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(1, Math.floor(parsedLimit)), 100_000)
      : 500
    const comments = deps.contents.listComments(contentId, safeLimit)
    return { contentId, total: deps.contents.countComments(contentId), comments }
  })

  app.get('/comments/records', async (request) => {
    const qSchema = z.object({
      platform: z.string().trim().max(30).optional(),
      q: z.string().trim().max(120).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(30),
      offset: z.coerce.number().int().min(0).default(0)
    })
    const query = qSchema.parse(request.query ?? {})
    return deps.contents.listRecords(query)
  })

  app.get('/comments/records/:id', async (request) => {
    const { id } = request.params as { id: string }
    const detail = deps.contents.getRecordDetail(id)
    if (!detail) throw Object.assign(new Error('采集记录不存在'), { statusCode: 404 })
    return detail
  })

  app.get('/comments/records/:id/comments', async (request) => {
    const { id } = request.params as { id: string }
    const stored = deps.contents.getContent(id)
    if (!stored) throw Object.assign(new Error('采集记录不存在'), { statusCode: 404 })

    const qSchema = z.object({
      level: z.enum(['all', 'parent', 'reply']).default('all'),
      q: z.string().trim().max(120).optional(),
      sort: z.enum(['likes', 'replies', 'time']).default('likes'),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      offset: z.coerce.number().int().min(0).default(0)
    })
    const query = qSchema.parse(request.query ?? {})
    return {
      contentId: id,
      ...deps.contents.queryComments(id, query)
    }
  })

  app.delete('/comments/records/:id', async (request) => {
    const { id } = request.params as { id: string }
    const removed = deps.contents.deleteContent(id)
    if (!removed) throw Object.assign(new Error('采集记录不存在'), { statusCode: 404 })
    return { id, deleted: true }
  })
}
