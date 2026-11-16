import type { CollectResult } from '../../collectors/types.js'
import { collectorError } from '../../collectors/base.js'
import { detectPlatform, fetchBilibiliComments, fetchContent } from '../../collectors/index.js'
import type { ContentRepository } from '../../infra/db/repositories/content-repository.js'
import type { PlatformCredentialService } from '../credentials/platform-credentials.js'

export type FetchPreviewInput = {
  url: string
  maxComments: number
  includeReplies: boolean
}

export class CommentService {
  constructor(
    private readonly repo: ContentRepository,
    private readonly credentials?: PlatformCredentialService
  ) {}

  async fetchPreview(
    input: FetchPreviewInput,
    externalSignal?: AbortSignal
  ): Promise<CollectResult & { localContentId: string }> {
    const platform = detectPlatform(input.url)
    if (platform !== 'bilibili') {
      throw collectorError(
        'CAPABILITY_UNAVAILABLE',
        platform === 'douyin'
          ? '抖音采集需要签名与登录态，当前未启用；登录态可先保存'
          : '小红书采集需要登录态与页面上下文，当前未启用；登录态可先保存'
      )
    }

    const timeoutSignal = AbortSignal.timeout(60_000)
    const signal = externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal
    const cookie = this.credentials?.resolveCookie('bilibili') ?? undefined

    const content = await fetchContent(input.url, signal, cookie)
    const aid = (content as { aid?: number }).aid
    if (!aid) throw collectorError('EMPTY_RESULT', '未获取到视频 aid')

    const fetched = await fetchBilibiliComments({
      aid,
      maxComments: input.maxComments,
      includeReplies: input.includeReplies,
      signal,
      ...(cookie ? { cookie } : {})
    })

    const stored = this.repo.upsertContent(content)
    this.repo.insertComments(stored.id, fetched.comments)

    return {
      content,
      comments: fetched.comments,
      totalFetched: fetched.totalFetched,
      warnings: fetched.warnings,
      localContentId: stored.id
    }
  }
}
