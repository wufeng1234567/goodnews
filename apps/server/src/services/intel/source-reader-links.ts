import type { IntelLink, ReadLinkedSourceSummary, ReadSourceResult } from '@goodnews/contracts'
import { isSafePublicHttpUrl } from '../../agent/local-web-tools.js'
import { normalizeGlobalUrl } from '../hot/triage/layer1-clean.js'

const FOLLOW_LINK_TIMEOUT_MS = 12_000
const FOLLOW_LINK_CONTENT_LIMIT = 1_800

const NON_FOLLOWABLE_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|mp4|webm|mov|m3u8|mp3|wav|ogg|zip|rar|7z|tar|gz|bz2|exe|msi|dmg|pkg|apk|deb|rpm|pdf)(?:$|\?)/i

const NON_FOLLOWABLE_HOST_SET = new Set([
  't.co',
  'pic.x.com',
  'pic.twitter.com',
  'pbs.twimg.com',
  'video.twimg.com',
  'abs.twimg.com',
  'i.redd.it',
  'v.redd.it',
  'preview.redd.it'
])

const NON_FOLLOWABLE_PATH_RE = /\/(?:intent|hashtag|login|signin|signup|oauth|share)\b/i

function scoreFollowCandidate(rawUrl: string): number {
  try {
    const u = new URL(rawUrl)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    if (host === 'github.com') return 10
    if (
      host.startsWith('docs.') ||
      host.startsWith('support.') ||
      host.startsWith('developers.') ||
      host.endsWith('.google') ||
      host === 'anthropic.com' ||
      host === 'openai.com'
    ) {
      return 9
    }
    if (
      host === 'news.ycombinator.com' ||
      host === 'reddit.com' ||
      host === 'v2ex.com' ||
      host === 't.me' ||
      host === 'x.com' ||
      host === 'twitter.com'
    ) {
      return 8
    }
    if (host === 'drive.google.com' || host === 'docs.google.com') return 7
    return 5
  } catch {
    return 0
  }
}

/** 从已提取外链中筛选适合 1 跳递归深读的公开高信号网页链接（过滤内网/SSRF、自链、图片二进制与登录分享噪声）。 */
export function selectFollowableLinks(
  primaryUrl: string,
  links: IntelLink[],
  maxCount = 3
): string[] {
  const limit = Math.min(4, Math.max(1, Math.floor(maxCount)))
  const selfNormalized = normalizeGlobalUrl(primaryUrl).toLowerCase()
  const seen = new Set<string>([selfNormalized])
  const candidates: Array<{ url: string; score: number; order: number }> = []

  for (let i = 0; i < links.length; i += 1) {
    const raw = links[i]?.url?.trim()
    if (!raw || !isSafePublicHttpUrl(raw)) continue
    let parsed: URL
    try {
      parsed = new URL(raw)
    } catch {
      continue
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (NON_FOLLOWABLE_HOST_SET.has(host)) continue
    if (NON_FOLLOWABLE_EXT_RE.test(parsed.pathname)) continue
    if (NON_FOLLOWABLE_PATH_RE.test(parsed.pathname)) continue

    const normalized = normalizeGlobalUrl(parsed.toString()).toLowerCase()
    if (seen.has(normalized)) continue
    seen.add(normalized)
    candidates.push({ url: parsed.toString(), score: scoreFollowCandidate(parsed.toString()), order: i })
  }

  candidates.sort((a, b) => b.score - a.score || a.order - b.order)
  return candidates.slice(0, limit).map((c) => c.url)
}

function toLinkedSourceSummary(res: ReadSourceResult): ReadLinkedSourceSummary {
  return {
    ok: res.ok,
    kind: res.kind,
    platform: res.platform,
    source: res.source,
    url: res.url,
    author: res.author,
    title: res.title,
    publishedAt: res.publishedAt,
    content: res.content ? res.content.slice(0, FOLLOW_LINK_CONTENT_LIMIT) : null,
    ...(res.images && res.images.length > 0 ? { images: res.images.slice(0, 6) } : {}),
    ...(res.error ? { error: res.error } : {})
  }
}

export type LinkedSourceReaderFn = (
  url: string,
  opts: { signal?: AbortSignal; followLinks?: boolean }
) => Promise<ReadSourceResult>

/** 汇总主帖外链、引用/父推链接以及评论区举证外链，作为 1 跳深读的完整候选集合。 */
function collectFollowCandidates(primary: ReadSourceResult): IntelLink[] {
  const candidates: IntelLink[] = [...primary.links]
  const seenPrimary = new Set(
    primary.links.map((item) => normalizeGlobalUrl(item.url).toLowerCase())
  )

  if (primary.quotedUrl) {
    const key = normalizeGlobalUrl(primary.quotedUrl).toLowerCase()
    if (!seenPrimary.has(key)) {
      seenPrimary.add(key)
      candidates.push({ text: '引用推文', url: primary.quotedUrl })
    }
  }
  if (primary.parentUrl) {
    const key = normalizeGlobalUrl(primary.parentUrl).toLowerCase()
    if (!seenPrimary.has(key)) {
      seenPrimary.add(key)
      candidates.push({ text: '父推文', url: primary.parentUrl })
    }
  }

  for (const comment of primary.comments ?? []) {
    if (!comment.links || comment.links.length === 0) continue
    candidates.push(...comment.links)
  }
  return candidates
}

/** 对主结果提取出的高信号外链执行严格 1 跳并发深读（单链失败或超时不影响主结果）。 */
export async function attachLinkedSources(
  primary: ReadSourceResult,
  options: {
    maxFollowLinks?: number
    signal?: AbortSignal
    reader: LinkedSourceReaderFn
  }
): Promise<ReadSourceResult> {
  if (!primary.ok) return primary
  const candidateLinks = collectFollowCandidates(primary)
  if (candidateLinks.length === 0) return primary
  const targetUrls = selectFollowableLinks(primary.url, candidateLinks, options.maxFollowLinks ?? 3)
  if (targetUrls.length === 0) return primary

  const summaries = await Promise.all(
    targetUrls.map(async (targetUrl): Promise<ReadLinkedSourceSummary> => {
      const timeoutSignal = AbortSignal.timeout(FOLLOW_LINK_TIMEOUT_MS)
      const hopSignal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal
      try {
        const res = await options.reader(targetUrl, {
          signal: hopSignal,
          followLinks: false
        })
        return toLinkedSourceSummary(res)
      } catch (err) {
        let host = 'Web'
        try {
          host = new URL(targetUrl).hostname.replace(/^www\./, '')
        } catch {
          // 忽略解析异常
        }
        return {
          ok: false,
          kind: 'webpage',
          platform: 'Web',
          source: host,
          url: targetUrl,
          author: null,
          title: null,
          publishedAt: null,
          content: null,
          error: err instanceof Error ? err.message : '外链深读超时或失败'
        }
      }
    })
  )

  return {
    ...primary,
    linkedSources: summaries
  }
}
