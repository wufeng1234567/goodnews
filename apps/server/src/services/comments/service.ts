import { join } from 'node:path'
import type {
  BilibiliCreatorFeedResult,
  CommentSortMode,
  EcommerceCollectMode,
  ReviewFilter,
  XhsCollectMode
} from '@goodnews/contracts'
import type { CollectResult } from '../../collectors/types.js'
import type { CollectedComment, CollectedContent } from '../../collectors/types.js'
import { collectorError } from '../../collectors/base.js'
import type { BrowserStageEvent } from '../../collectors/browser-human-gate.js'
import { fetchBilibiliCreatorVideos, parseBilibiliSpaceUrl } from '../../collectors/bilibili.js'
import {
  detectPlatform,
  fetchBilibiliComments,
  fetchContent,
  fetchJdProductReviews,
  fetchTaobaoProductReviews,
  normalizeSourceUrl
} from '../../collectors/index.js'
import {
  extractAwemeId,
  fetchDouyinComments,
  fetchDouyinShareMeta,
  resolveDouyinUrl
} from '../../collectors/douyin.js'
import { fetchXiaohongshuNote } from '../../collectors/xiaohongshu.js'
import type { SocialAccountPlatform } from '@goodnews/contracts'
import type { ContentRepository, StoredContent } from '../../infra/db/repositories/content-repository.js'
import type { PlatformAccountService } from '../credentials/platform-accounts.js'
import type { PlatformCredentialService } from '../credentials/platform-credentials.js'

export type FetchPreviewInput = {
  url: string
  maxComments: number
  includeReplies: boolean
  cursor?: string
  accountId?: string
  xhsMode?: XhsCollectMode
  ecomMode?: EcommerceCollectMode
  reviewFilter?: ReviewFilter
  sortMode?: CommentSortMode
  maxParentPages?: number
  maxReplyRoots?: number
  maxReplyPagesPerRoot?: number
  maxTotalRequests?: number
  interactive?: boolean
}

export type FetchPreviewResult = CollectResult & {
  localContentId: string
  nextCursor: string | null
}

const FETCH_TIMEOUT_MS = 180_000

function countTree(comments: CollectedComment[]): number {
  return comments.reduce((sum, comment) => sum + 1 + comment.replies.length, 0)
}

function applyStoredMeta(content: CollectedContent, stored: StoredContent): CollectedContent {
  return {
    ...content,
    title: stored.title || content.title,
    author: stored.author ?? content.author ?? null,
    authorUid: stored.authorUid ?? content.authorUid ?? null,
    publishedAt: stored.publishedAt ?? content.publishedAt ?? null
  }
}

export class CommentService {
  constructor(
    private readonly repo: ContentRepository,
    private readonly credentials?: PlatformCredentialService,
    private readonly dataDir?: string,
    private readonly platformAccounts?: PlatformAccountService
  ) {}

  private resolvePlatformAuth(
    platform: SocialAccountPlatform,
    accountId?: string,
    allowCredential = true
  ): { cookie?: string; profileDir?: string } {
    if (!allowCredential) return {}
    const poolMatch = this.platformAccounts?.resolveActiveAccount(platform, accountId)
    if (poolMatch) {
      this.platformAccounts?.recordUsage(poolMatch.id)
      return {
        ...(poolMatch.cookie ? { cookie: poolMatch.cookie } : {}),
        profileDir: poolMatch.profileDir
      }
    }
    const cookie = this.credentials?.resolveCookie(platform) ?? undefined
    const profileDir = this.dataDir ? join(this.dataDir, 'browser-profiles', platform) : undefined
    return {
      ...(cookie ? { cookie } : {}),
      ...(profileDir ? { profileDir } : {})
    }
  }

  resolveBilibiliCookie(): string | undefined {
    return this.resolvePlatformAuth('bilibili').cookie
  }

  async fetchPreview(
    input: FetchPreviewInput,
    externalSignal?: AbortSignal,
    onProgress?: (fetched: number, nextCursor: string | null) => void,
    options: { timeoutMs?: number; onStatus?: (event: BrowserStageEvent) => void } = {}
  ): Promise<FetchPreviewResult> {
    const effectiveInteractive = Boolean(input.interactive && process.env.NODE_ENV !== 'test')
    const timeoutMs = options.timeoutMs ?? (effectiveInteractive ? 300_000 : FETCH_TIMEOUT_MS)
    const timeoutSignal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null
    const signal = externalSignal
      ? timeoutSignal
        ? AbortSignal.any([externalSignal, timeoutSignal])
        : externalSignal
      : (timeoutSignal ?? new AbortController().signal)

    const url = await normalizeSourceUrl(input.url, signal)
    const platform = detectPlatform(url)
    const effectiveSortMode: CommentSortMode = input.sortMode ?? 'hot'
    const effectiveMaxComments =
      effectiveSortMode === 'hot' && input.maxParentPages !== undefined
        ? Math.max(input.maxComments, input.maxParentPages * 20)
        : input.maxComments

    if (platform === 'bilibili') {
      const { cookie } = this.resolvePlatformAuth('bilibili', input.accountId)
      const content = await fetchContent(url, signal, cookie)
      const aid = (content as { aid?: number }).aid
      if (!aid) throw collectorError('EMPTY_RESULT', '未获取到视频 aid')
      const rawStat = content.raw?.stat as { reply?: unknown } | undefined
      const expectedTotalCount =
        typeof rawStat?.reply === 'number' && Number.isFinite(rawStat.reply) ? rawStat.reply : undefined

      const fetched = await fetchBilibiliComments({
        aid,
        ...(content.authorUid ? { ownerMid: content.authorUid } : {}),
        maxComments: effectiveMaxComments,
        includeReplies: input.includeReplies,
        signal,
        ...(cookie ? { cookie } : {}),
        ...(expectedTotalCount !== undefined ? { expectedTotalCount } : {}),
        ...(input.sortMode ? { sortMode: input.sortMode } : {}),
        ...(input.maxParentPages !== undefined ? { maxParentPages: input.maxParentPages } : {}),
        ...(input.maxReplyRoots !== undefined ? { maxReplyRoots: input.maxReplyRoots } : {}),
        ...(input.maxReplyPagesPerRoot !== undefined
          ? { maxReplyPagesPerRoot: input.maxReplyPagesPerRoot }
          : {}),
        ...(input.maxTotalRequests !== undefined
          ? { maxTotalRequests: input.maxTotalRequests }
          : {}),
        ...(onProgress ? { onProgress: (count: number) => onProgress(count, null) } : {})
      })

      const stored = this.repo.upsertContent(content, {
        fetchStats: fetched.fetchStats,
        warnings: fetched.warnings
      })
      this.repo.insertComments(stored.id, fetched.comments)

      return {
        content: applyStoredMeta(content, stored),
        comments: fetched.comments,
        totalFetched: countTree(fetched.comments),
        warnings: fetched.warnings,
        fetchStats: fetched.fetchStats,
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

      const { cookie, profileDir } = this.resolvePlatformAuth('douyin', input.accountId)
      const fetched = await fetchDouyinComments({
        awemeId,
        maxComments: effectiveMaxComments,
        includeReplies: input.includeReplies,
        signal,
        ...(cookie ? { cookie } : {}),
        ...(profileDir ? { profileDir, enableBrowserFallback: true } : {}),
        ...(input.cursor ? { cursor: input.cursor } : {}),
        ...(input.sortMode ? { sortMode: input.sortMode } : {}),
        ...(input.maxParentPages !== undefined ? { maxParentPages: input.maxParentPages } : {}),
        ...(input.maxReplyRoots !== undefined ? { maxReplyRoots: input.maxReplyRoots } : {}),
        ...(input.maxReplyPagesPerRoot !== undefined
          ? { maxReplyPagesPerRoot: input.maxReplyPagesPerRoot }
          : {}),
        ...(input.maxTotalRequests !== undefined
          ? { maxTotalRequests: input.maxTotalRequests }
          : {}),
        ...(onProgress
          ? { onProgress: (count: number, next: string | null) => onProgress(count, next) }
          : {})
      })

      const share =
        (await fetchDouyinShareMeta(awemeId, signal, cookie).catch(() => null)) ??
        fetched.contentMeta ??
        null
      const content: CollectedContent = {
        platform: 'douyin',
        contentId: awemeId,
        url: `https://www.douyin.com/video/${awemeId}`,
        title: share?.title ?? `抖音视频 ${awemeId}`,
        author: share?.author ?? null,
        ...(share?.authorUid ? { authorUid: share.authorUid } : {}),
        publishedAt: share?.publishedAt ?? null,
        raw: share
          ? {
              ...(share.stats ? { stats: share.stats } : {}),
              ...(share.coverUrl ? { coverUrl: share.coverUrl } : {}),
              ...(share.authorSecUid
                ? {
                    authorSecUid: share.authorSecUid,
                    authorUrl: `https://www.douyin.com/user/${share.authorSecUid}`
                  }
                : {})
            }
          : {}
      }
      const allWarnings = [...fetched.warnings, ...(share ? [] : ['douyin_detail_unavailable'])]
      const stored = this.repo.upsertContent(content, {
        fetchStats: fetched.fetchStats,
        warnings: allWarnings
      })
      this.repo.insertComments(stored.id, fetched.comments)

      return {
        content: applyStoredMeta(content, stored),
        comments: fetched.comments,
        totalFetched: countTree(fetched.comments),
        warnings: allWarnings,
        fetchStats: fetched.fetchStats,
        localContentId: stored.id,
        nextCursor: fetched.nextCursor
      }
    }

    if (platform === 'taobao' || platform === 'jd') {
      const ecomMode: EcommerceCollectMode = input.ecomMode ?? 'safe_probe'
      // 默认安全探测模式下严格零个人 Cookie，仅在 guarded_comments 时加载账号池或已保存凭据
      const { cookie, profileDir } = this.resolvePlatformAuth(
        platform,
        input.accountId,
        ecomMode === 'guarded_comments'
      )
      const fetched =
        platform === 'taobao'
          ? await fetchTaobaoProductReviews({
              url,
              maxComments: effectiveMaxComments,
              includeReplies: input.includeReplies,
              mode: ecomMode,
              ...(input.sortMode ? { sortMode: input.sortMode } : {}),
              ...(input.reviewFilter ? { reviewFilter: input.reviewFilter } : {}),
              ...(input.maxParentPages !== undefined ? { maxParentPages: input.maxParentPages } : {}),
              ...(cookie ? { cookie } : {}),
              ...(profileDir ? { profileDir } : {}),
              ...(effectiveInteractive ? { interactive: true } : {}),
              ...(options.onStatus ? { onStatus: options.onStatus } : {}),
              signal,
              ...(onProgress ? { onProgress: (count: number) => onProgress(count, null) } : {})
            })
          : await fetchJdProductReviews({
              url,
              maxComments: effectiveMaxComments,
              includeReplies: input.includeReplies,
              mode: ecomMode,
              ...(input.sortMode ? { sortMode: input.sortMode } : {}),
              ...(input.reviewFilter ? { reviewFilter: input.reviewFilter } : {}),
              ...(input.maxParentPages !== undefined ? { maxParentPages: input.maxParentPages } : {}),
              ...(cookie ? { cookie } : {}),
              ...(profileDir ? { profileDir } : {}),
              ...(effectiveInteractive ? { interactive: true } : {}),
              ...(options.onStatus ? { onStatus: options.onStatus } : {}),
              signal,
              ...(onProgress ? { onProgress: (count: number) => onProgress(count, null) } : {})
            })

      const stored = this.repo.upsertContent(fetched.content, {
        fetchStats: fetched.fetchStats,
        warnings: fetched.warnings
      })
      if (fetched.comments.length > 0) {
        this.repo.insertComments(stored.id, fetched.comments)
      }
      return {
        ...fetched,
        content: applyStoredMeta(fetched.content, stored),
        totalFetched: countTree(fetched.comments),
        localContentId: stored.id,
        nextCursor: null
      }
    }

    // 小红书默认走完全免登录 HTML 提取，严禁未授权读用户 Cookie
    const xhsMode: XhsCollectMode = input.xhsMode ?? 'safe_note_only'
    const { cookie, profileDir } = this.resolvePlatformAuth(
      'xiaohongshu',
      input.accountId,
      xhsMode === 'guarded_comments'
    )
    const fetched = await fetchXiaohongshuNote({
      url,
      mode: xhsMode,
      maxComments: effectiveMaxComments,
      includeReplies: input.includeReplies,
      signal,
      ...(input.sortMode ? { sortMode: input.sortMode } : {}),
      ...(input.maxParentPages !== undefined ? { maxParentPages: input.maxParentPages } : {}),
      ...(input.maxReplyRoots !== undefined ? { maxReplyRoots: input.maxReplyRoots } : {}),
      ...(cookie ? { cookie } : {}),
      ...(profileDir ? { profileDir } : {}),
      ...(xhsMode === 'guarded_comments' && effectiveInteractive ? { interactive: true } : {}),
      ...(xhsMode === 'guarded_comments' && options.onStatus ? { onStatus: options.onStatus } : {}),
      ...(onProgress ? { onProgress: (count: number) => onProgress(count, null) } : {})
    })

    const stored = this.repo.upsertContent(fetched.content, {
      fetchStats: fetched.fetchStats,
      warnings: fetched.warnings
    })
    if (fetched.comments.length > 0) {
      this.repo.insertComments(stored.id, fetched.comments)
    }

    return {
      content: applyStoredMeta(fetched.content, stored),
      comments: fetched.comments,
      totalFetched: fetched.totalFetched,
      warnings: fetched.warnings,
      fetchStats: fetched.fetchStats,
      localContentId: stored.id,
      nextCursor: null
    }
  }

  /** 定向采集 B 站 UP 主近期投稿视频列表（默认使用免登录 WBI + buvid3 访客模式）。 */
  async fetchCreatorFeed(
    input: { url: string; limit?: number; keyword?: string },
    externalSignal?: AbortSignal
  ): Promise<BilibiliCreatorFeedResult> {
    const timeoutSignal = AbortSignal.timeout(30_000)
    const signal = externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal
    const normalized = await normalizeSourceUrl(input.url, signal)
    const space = parseBilibiliSpaceUrl(normalized)
    if (!space) {
      throw collectorError(
        'INVALID_ARGUMENT',
        '当前仅支持 B 站 UP 主主页链接（例如 https://space.bilibili.com/123456）'
      )
    }

    const cookie = this.resolveBilibiliCookie()
    return fetchBilibiliCreatorVideos(space.mid, {
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
      ...(input.keyword ? { keyword: input.keyword } : {}),
      signal,
      ...(cookie ? { cookie } : {})
    })
  }
}
