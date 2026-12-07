import type { IntelLink, ReadSourceComment, ReadSourceResult } from '@goodnews/contracts'
import { isSafePublicHttpUrl } from '../../agent/local-web-tools.js'
import { asArray, asRecord, asString } from '../../collectors/base.js'
import { cleanText, decodeEntities, parseDate, stripHtml } from '../ingest/clean.js'
import {
  extractImagesFromMarkup,
  extractOutboundWebLinks,
  isDirectImageUrl,
  pushEvidenceImage
} from './media-extract.js'

function isRedditHostUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '')
    return host === 'reddit.com' || host.endsWith('.reddit.com') || host === 'redd.it'
  } catch {
    return false
  }
}

export function parseHnAlgoliaItemPayload(payload: unknown, itemId: string): ReadSourceResult {
  const rec = asRecord(payload)
  const title = cleanText(decodeEntities(asString(rec.title))) || null
  const author = asString(rec.author) || null
  const publishedAt = parseDate(asString(rec.created_at))
  const points = typeof rec.points === 'number' ? rec.points : undefined
  const bodyText = cleanText(stripHtml(decodeEntities(asString(rec.text))))
  const rawLinkedUrl = asString(rec.url).trim()
  const linkedUrl = rawLinkedUrl && isSafePublicHttpUrl(rawLinkedUrl) ? rawLinkedUrl : ''
  const links: IntelLink[] = linkedUrl ? [{ text: title ?? linkedUrl, url: linkedUrl }] : []

  const comments: ReadSourceComment[] = []
  for (const child of asArray(rec.children).slice(0, 45)) {
    const c = asRecord(child)
    const text = cleanText(stripHtml(decodeEntities(asString(c.text))))
    if (!text || text.length < 12) continue
    comments.push({
      author: asString(c.author) || null,
      text: text.slice(0, 480),
      publishedAt: parseDate(asString(c.created_at))
    })
    if (comments.length >= 15) break
  }

  const contentParts: string[] = []
  if (title) contentParts.push(title)
  if (linkedUrl) contentParts.push(`原文链接：${linkedUrl}`)
  if (bodyText) contentParts.push(bodyText.slice(0, 2200))

  return {
    ok: Boolean(title || bodyText || comments.length > 0),
    kind: 'hackernews',
    platform: 'Hacker News',
    source: 'Hacker News',
    url: `https://news.ycombinator.com/item?id=${itemId}`,
    author,
    title,
    publishedAt,
    metrics: {
      ...(points !== undefined ? { points } : {}),
      comments: asArray(rec.children).length
    },
    content: contentParts.join('\n\n') || null,
    comments,
    links
  }
}

export function parseV2exTopicDetailPayload(
  topicPayload: unknown,
  repliesPayload: unknown,
  topicId: string
): ReadSourceResult {
  const topicRow = Array.isArray(topicPayload) ? asRecord(topicPayload[0]) : asRecord(topicPayload)
  const title = cleanText(decodeEntities(asString(topicRow.title))) || null
  const rawContent = asString(topicRow.content)
  const rawRendered = asString(topicRow.content_rendered)
  const content = cleanText(stripHtml(decodeEntities(rawContent || rawRendered)))
  const rawTopicUrl = asString(topicRow.url).trim()
  const topicUrl =
    rawTopicUrl && isSafePublicHttpUrl(rawTopicUrl)
      ? rawTopicUrl
      : `https://www.v2ex.com/t/${topicId}`
  const images = extractImagesFromMarkup(`${rawRendered}\n${rawContent}`, {
    limit: 10,
    baseUrl: 'https://www.v2ex.com'
  })
  const links = extractOutboundWebLinks(`${rawRendered}\n${rawContent}`, {
    limit: 6,
    excludeHosts: ['v2ex.com', 'global.v2ex.com'],
    excludeUrl: topicUrl
  })
  const author = asString(asRecord(topicRow.member).username) || null
  const nodeTitle = cleanText(asString(asRecord(topicRow.node).title))
  const created = typeof topicRow.created === 'number' ? topicRow.created : undefined
  const publishedAt = created && created > 0 ? new Date(created * 1000).toISOString() : null
  const repliesCount = typeof topicRow.replies === 'number' ? topicRow.replies : undefined

  const replyRows = Array.isArray(repliesPayload) ? repliesPayload : []
  const comments: ReadSourceComment[] = []
  for (const raw of replyRows) {
    const r = asRecord(raw)
    const rawReply = asString(r.content)
    const rawReplyRendered = asString(r.content_rendered)
    const replyImages = extractImagesFromMarkup(`${rawReplyRendered}\n${rawReply}`, {
      limit: 4,
      baseUrl: 'https://www.v2ex.com'
    })
    const text = cleanText(stripHtml(decodeEntities(rawReply || rawReplyRendered)))
    if (!text && replyImages.length === 0) continue
    const rc = typeof r.created === 'number' ? r.created : undefined
    comments.push({
      author: asString(asRecord(r.member).username) || null,
      text: (text || '[附图]').slice(0, 420),
      publishedAt: rc && rc > 0 ? new Date(rc * 1000).toISOString() : null,
      ...(replyImages.length > 0 ? { images: replyImages } : {})
    })
    if (comments.length >= 25) break
  }

  return {
    ok: Boolean(title || content || images.length > 0),
    kind: 'v2ex',
    platform: 'V2EX',
    source: nodeTitle ? `V2EX · ${nodeTitle}` : 'V2EX',
    url: topicUrl,
    author,
    title,
    publishedAt,
    metrics: {
      comments: repliesCount !== undefined ? repliesCount : replyRows.length
    },
    content: (content || title || '').slice(0, 3200) || null,
    ...(images.length > 0 ? { images } : {}),
    comments,
    links
  }
}

function extractRedditPostImages(
  post: Record<string, unknown> | null,
  externalUrl: string,
  rawSelftext: string
): string[] {
  const images: string[] = []
  const seen = new Set<string>()
  const pushImg = (raw: string | null | undefined): void => {
    pushEvidenceImage(images, seen, raw, 12)
  }

  if (externalUrl && isDirectImageUrl(externalUrl)) pushImg(externalUrl)

  if (post) {
    const mediaMeta = asRecord(post.media_metadata)
    const galleryItems = asArray(asRecord(post.gallery_data).items)
    const handledIds = new Set<string>()

    const pushMetaEntry = (mediaId: string): void => {
      if (!mediaId || handledIds.has(mediaId)) return
      handledIds.add(mediaId)
      const meta = asRecord(mediaMeta[mediaId])
      const status = asString(meta.status).toLowerCase()
      if (status && status !== 'valid') return
      const s = asRecord(meta.s)
      const direct = asString(s.u) || asString(s.gif)
      if (direct) {
        pushImg(direct)
        return
      }
      const previews = asArray(meta.p)
      const largest = previews.length > 0 ? asRecord(previews[previews.length - 1]) : null
      if (largest) pushImg(asString(largest.u))
    }

    for (const item of galleryItems) {
      pushMetaEntry(asString(asRecord(item).media_id))
    }
    for (const mediaId of Object.keys(mediaMeta)) {
      pushMetaEntry(mediaId)
    }

    if (images.length === 0) {
      const postHint = asString(post.post_hint).toLowerCase()
      const previewImages = asArray(asRecord(post.preview).images)
      for (const entry of previewImages) {
        const srcUrl = decodeEntities(asString(asRecord(asRecord(entry).source).url))
        if (!srcUrl) continue
        if (postHint === 'image' || /(?:i\.redd\.it|preview\.redd\.it|i\.imgur\.com)\//i.test(srcUrl)) {
          pushImg(srcUrl)
        }
      }
    }
  }

  for (const inlineImg of extractImagesFromMarkup(rawSelftext, { limit: 8 })) {
    pushImg(inlineImg)
  }

  return images
}

export function parseArcticShiftThreadPayload(
  postPayload: unknown,
  commentsPayload: unknown,
  postId: string,
  fallbackSubreddit?: string | null
): ReadSourceResult | null {
  const postRows = asArray(asRecord(postPayload).data)
  const post = postRows.length > 0 ? asRecord(postRows[0]) : null
  const rawComments = asArray(asRecord(commentsPayload).data)
  if (!post && rawComments.length === 0) return null

  const rawTitle = post ? cleanText(decodeEntities(asString(post.title))) : ''
  const title = rawTitle && !/^\[(?:deleted|removed)\]$/i.test(rawTitle) ? rawTitle : null
  const subreddit = (post ? asString(post.subreddit) : '') || fallbackSubreddit || null
  const rawAuthor = post ? asString(post.author) : ''
  const author =
    rawAuthor && !/^\[(?:deleted|removed)\]$/i.test(rawAuthor) ? `u/${rawAuthor}` : null
  const createdUtc = post && typeof post.created_utc === 'number' ? post.created_utc : undefined
  const publishedAt =
    createdUtc && createdUtc > 0 ? new Date(createdUtc * 1000).toISOString() : null
  const points = post && typeof post.score === 'number' ? post.score : undefined
  const numComments = post && typeof post.num_comments === 'number' ? post.num_comments : undefined
  const permalink = post ? asString(post.permalink).trim() : ''
  const safePermalink = permalink.startsWith('/') && !permalink.startsWith('//') ? permalink : ''
  const canonicalUrl = safePermalink
    ? `https://www.reddit.com${safePermalink}`
    : subreddit
      ? `https://www.reddit.com/r/${subreddit}/comments/${postId}/`
      : `https://www.reddit.com/comments/${postId}/`

  const rawSelfOrig = post ? asString(post.selftext) : ''
  const rawSelf = rawSelfOrig ? cleanText(stripHtml(decodeEntities(rawSelfOrig))) : ''
  const selftext = /^\[(?:deleted|removed)\]$/i.test(rawSelf) ? '' : rawSelf
  const rawExternalUrl = post ? asString(post.url).trim() : ''
  const externalUrl = rawExternalUrl && isSafePublicHttpUrl(rawExternalUrl) ? rawExternalUrl : ''
  const images = extractRedditPostImages(post, externalUrl, selftext ? rawSelfOrig : '')
  const directImg = Boolean(externalUrl && isDirectImageUrl(externalUrl))
  const links: IntelLink[] = []
  const seenLinks = new Set<string>()
  if (externalUrl && !isRedditHostUrl(externalUrl) && !directImg) {
    seenLinks.add(externalUrl)
    links.push({ text: title ?? externalUrl, url: externalUrl })
  }
  for (const selfLink of extractOutboundWebLinks(selftext ? rawSelfOrig : '', {
    limit: 6,
    excludeHosts: ['reddit.com', 'old.reddit.com', 'redd.it'],
    excludeUrl: canonicalUrl
  })) {
    if (seenLinks.has(selfLink.url)) continue
    seenLinks.add(selfLink.url)
    links.push(selfLink)
    if (links.length >= 8) break
  }

  const sortedComments = [...rawComments]
    .map((entry) => asRecord(entry))
    .sort((a, b) => {
      const sa = typeof a.score === 'number' ? a.score : 0
      const sb = typeof b.score === 'number' ? b.score : 0
      return sb - sa
    })

  const comments: ReadSourceComment[] = []
  for (const c of sortedComments) {
    const cAuthor = asString(c.author)
    if (/^AutoModerator$/i.test(cAuthor)) continue
    const rawCommentBody = asString(c.body)
    const commentImages = extractImagesFromMarkup(rawCommentBody, { limit: 4 })
    const text = cleanText(stripHtml(decodeEntities(rawCommentBody)))
    if ((!text || /^\[(?:deleted|removed)\]$/i.test(text) || text.length < 6) && commentImages.length === 0) {
      continue
    }
    const cc = typeof c.created_utc === 'number' ? c.created_utc : undefined
    const score = typeof c.score === 'number' ? c.score : undefined
    const cPermalink = asString(c.permalink).trim()
    const safeCPermalink =
      cPermalink.startsWith('/') && !cPermalink.startsWith('//') ? cPermalink : ''
    comments.push({
      author: cAuthor && !/^\[(?:deleted|removed)\]$/i.test(cAuthor) ? `u/${cAuthor}` : null,
      text: (text || '[附图]').slice(0, 480),
      publishedAt: cc && cc > 0 ? new Date(cc * 1000).toISOString() : null,
      ...(score !== undefined ? { score } : {}),
      ...(safeCPermalink ? { url: `https://www.reddit.com${safeCPermalink}` } : {}),
      ...(commentImages.length > 0 ? { images: commentImages } : {})
    })
    if (comments.length >= 25) break
  }

  const contentParts: string[] = []
  if (title) contentParts.push(title)
  if (externalUrl && !isRedditHostUrl(externalUrl)) {
    contentParts.push(`原文链接：${externalUrl}`)
  }
  if (selftext) contentParts.push(selftext.slice(0, 3200))

  return {
    ok: Boolean(title || selftext || images.length > 0 || comments.length > 0),
    kind: 'reddit',
    platform: 'Reddit',
    source: subreddit ? `Reddit · r/${subreddit}` : 'Reddit',
    url: canonicalUrl,
    author,
    title,
    publishedAt,
    metrics: {
      ...(points !== undefined ? { points } : {}),
      comments: numComments !== undefined ? numComments : comments.length
    },
    content: contentParts.join('\n\n') || null,
    ...(images.length > 0 ? { images } : {}),
    comments,
    links
  }
}
