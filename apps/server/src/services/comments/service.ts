import type { CollectResult } from '../../collectors/types.js'
import type { CollectedContent } from '../../collectors/types.js'
import { collectorError } from '../../collectors/base.js'
import { detectPlatform, fetchBilibiliComments, fetchContent } from '../../collectors/index.js'
import { extractAwemeId, fetchDouyinComments, resolveDouyinUrl } from '../../collectors/douyin.js'
import { fetchXiaohongshuContent } from '../../collectors/xiaohongshu.js'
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

export class CommentService {
  constructor(
    private readonly repo: ContentRepository,
    private readonly credentials?: PlatformCredentialService
  ) {}

  async fetchPreview(
    input: FetchPreviewInput,
    externalSignal?: AbortSignal,
    onProgress?: (fetched: number, nextCursor: string | null) => void
  ): Promise<FetchPreviewResult> {
    const platform = detectPlatform(input.url)
    const timeoutSignal = AbortSignal.timeout(120_000)
    const signal = externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal

    if (platform === 'bilibili') {
      const cookie = this.credentials?.resolveCookie('bilibili') ?? undefined
      const content = await fetchContent(input.url, signal, cookie)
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
        totalFetched: fetched.totalFetched,
        warnings: fetched.warnings,
        localContentId: stored.id,
        nextCursor: null
      }
    }

    if (platform === 'douyin') {
      const resolved = await resolveDouyinUrl(input.url, signal)
      const awemeId = extractAwemeId(resolved)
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

      const content: CollectedContent = {
        platform: 'douyin',
        contentId: awemeId,
        url: `https://www.douyin.com/video/${awemeId}`,
        title: `抖音视频 ${awemeId}`,
        author: null,
        publishedAt: null,
        raw: {}
      }

      const stored = this.repo.upsertContent(content)
      this.repo.insertComments(stored.id, fetched.comments)

      return {
        content,
        comments: fetched.comments,
        totalFetched: fetched.totalFetched,
        warnings: [...fetched.warnings, 'douyin_detail_unavailable'],
        localContentId: stored.id,
        nextCursor: fetched.nextCursor
      }
    }

    if (platform === 'xiaohongshu') {
      await fetchXiaohongshuContent()
    }

    throw collectorError('INVALID_ARGUMENT', '暂不支持的平台')
  }
}
