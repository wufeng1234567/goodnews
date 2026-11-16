import { join } from 'node:path'
import type { CollectResult } from '../../collectors/types.js'
import type { CollectedComment, CollectedContent } from '../../collectors/types.js'
import { collectorError } from '../../collectors/base.js'
import {
  detectPlatform,
  fetchBilibiliComments,
  fetchContent,
  normalizeSourceUrl
} from '../../collectors/index.js'
import {
  extractAwemeId,
  fetchDouyinComments,
  fetchDouyinShareTitle,
  resolveDouyinUrl
} from '../../collectors/douyin.js'
import { fetchXiaohongshuNote } from '../../collectors/xiaohongshu.js'
import type { ContentRepository } from '../../infra/db/repositories/content-repository.js'
import type { PlatformCredentialService } from '../credentials/platform-credentials.js'

export type FetchPreviewInput = {
  url: string
  maxComments: number
  includeReplies: boolean
  cursor?: string
}

export type FetchPreviewResult = CollectResult & {
  localContentId: string
  nextCursor: string | null
}

const FETCH_TIMEOUT_MS = 180_000

function countTree(comments: CollectedComment[]): number {
  return comments.reduce((sum, comment) => sum + 1 + comment.replies.length, 0)
}

export class CommentService {
  constructor(
    private readonly repo: ContentRepository,
    private readonly credentials?: PlatformCredentialService,
    private readonly dataDir?: string
  ) {}

  async fetchPreview(
    input: FetchPreviewInput,
    externalSignal?: AbortSignal,
    onProgress?: (fetched: number, nextCursor: string | null) => void,
    options: { timeoutMs?: number } = {}
  ): Promise<FetchPreviewResult> {
    const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS
    const timeoutSignal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null
    const signal = externalSignal
      ? timeoutSignal
        ? AbortSignal.any([externalSignal, timeoutSignal])
        : externalSignal
      : (timeoutSignal ?? new AbortController().signal)

    const url = await normalizeSourceUrl(input.url, signal)
    const platform = detectPlatform(url)

    if (platform === 'bilibili') {
      const cookie = this.credentials?.resolveCookie('bilibili') ?? undefined
      const content = await fetchContent(url, signal, cookie)
      const aid = (content as { aid?: number }).aid
      if (!aid) throw collectorError('EMPTY_RESULT', '未获取到视频 aid')

      const fetched = await fetchBilibiliComments({
        aid,
        maxComments: input.maxComments,
        includeReplies: input.includeReplies,
        signal,
        ...(cookie ? { cookie } : {}),
        ...(onProgress ? { onProgress: (count: number) => onProgress(count, null) } : {})
      })

      const stored = this.repo.upsertContent(content)
      this.repo.insertComments(stored.id, fetched.comments)

      return {
        content,
        comments: fetched.comments,
        totalFetched: countTree(fetched.comments),
        warnings: fetched.warnings,
        localContentId: stored.id,
        nextCursor: null
      }
    }

    if (platform === 'douyin') {
      const resolved = await resolveDouyinUrl(url, signal)
      const awemeId = extractAwemeId(resolved) ?? extractAwemeId(url)
      if (!awemeId) {
        throw collectorError(
          'INVALID_ARGUMENT',
          '无法从抖音链接识别 aweme_id，请使用视频链接或完整分享链接'
        )
      }

      const cookie = this.credentials?.resolveCookie('douyin') ?? undefined
      const fetched = await fetchDouyinComments({
        awemeId,
        maxComments: input.maxComments,
        includeReplies: input.includeReplies,
        signal,
        ...(cookie ? { cookie } : {}),
        ...(input.cursor ? { cursor: input.cursor } : {}),
        ...(onProgress
          ? { onProgress: (count: number, next: string | null) => onProgress(count, next) }
          : {})
      })

      const share = await fetchDouyinShareTitle(awemeId, signal, cookie).catch(() => null)
      const content: CollectedContent = {
        platform: 'douyin',
        contentId: awemeId,
        url: `https://www.douyin.com/video/${awemeId}`,
        title: share?.title ?? `抖音视频 ${awemeId}`,
        author: share?.author ?? null,
        publishedAt: null,
        raw: {}
      }

      const stored = this.repo.upsertContent(content)
      this.repo.insertComments(stored.id, fetched.comments)

      return {
        content,
        comments: fetched.comments,
        totalFetched: countTree(fetched.comments),
        warnings: [...fetched.warnings, ...(share ? [] : ['douyin_detail_unavailable'])],
        localContentId: stored.id,
        nextCursor: fetched.nextCursor
      }
    }

    const cookie = this.credentials?.resolveCookie('xiaohongshu') ?? undefined
    const fetched = await fetchXiaohongshuNote({
      url,
      maxComments: input.maxComments,
      includeReplies: input.includeReplies,
      signal,
      ...(cookie ? { cookie } : {}),
      ...(this.dataDir
        ? { profileDir: join(this.dataDir, 'browser-profiles', 'xiaohongshu') }
        : {}),
      ...(onProgress ? { onProgress: (count: number) => onProgress(count, null) } : {})
    })

    const stored = this.repo.upsertContent(fetched.content)
    this.repo.insertComments(stored.id, fetched.comments)

    return {
      content: fetched.content,
      comments: fetched.comments,
      totalFetched: fetched.totalFetched,
      warnings: fetched.warnings,
      localContentId: stored.id,
      nextCursor: null
    }
  }
}
