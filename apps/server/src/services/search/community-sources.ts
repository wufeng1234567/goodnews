import type { IntelLink, KeywordSearchItem } from '@goodnews/contracts'
import { parseHTML } from 'linkedom'
import { asRecord, asString } from '../../collectors/base.js'
import { proxyFetch } from '../../infra/net/proxy.js'
import { parseBingHtml } from '../diagnosis/search.js'
import { normalizeGlobalUrl } from '../hot/triage/layer1-clean.js'
import { cleanText, decodeEntities, parseDate, stripHtml } from '../ingest/clean.js'
import { parseFeed } from '../ingest/rss.js'
import {
  extractOutboundWebLinks,
  pushEvidenceImage
} from '../intel/media-extract.js'
import {
  buildTimeout,
  extractTagsFromText,
  inferExactDateFromTextOrUrl,
  isHardNoise,
  isResellerOrAd,
  makeItemId
} from './channels.js'
import { matchesQueryRelevance } from './planner.js'
import { buildCompactCommunityQuery } from './web-channels.js'

const COMMUNITY_TIMEOUT_MS = 7_500
const GEEK_FORUM_BING_TIMEOUT_MS = 5_500
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export type DirectCommunityEntry = {
  id: string
  platform: 'v2ex' | 'nodeseek' | 'telegram' | 'linuxdo'
  sourceName: string
  title: string
  summary: string
  content?: string
  url: string
  author: string | null
  publishedAt: string | null
  replies?: number
  views?: number
  images?: string[]
  links?: IntelLink[]
}

const V2EX_NODE_RULES: Array<[RegExp, string[]]> = [
  [/(?<![a-z])(?:claude|anthropic)(?![a-z])/i, ['claude']],
  [/(?<![a-z])(?:openai|gpt|chatgpt|codex)(?![a-z])/i, ['openai']],
  [/(?:(?<![a-z])(?:google|gemini|antigravity)(?![a-z])|反重力)/i, ['google']],
  [/(?<![a-z])(?:grok|xai|supergrok|deepseek|qwen|kimi)(?![a-z])/i, ['programmer', 'share']],
  [/(?:(?<![a-z])(?:cursor|mcp|agent|cline|windsurf)(?![a-z])|编程|代码)/i, ['programmer', 'create']],
  [/(?:优惠|白嫖|羊毛|免费|试用|拼车|套餐|订阅|会员)/i, ['deals']]
]

/** 根据查询词推断最多 2 个高相关 V2EX 公开节点名，用于免登录精准拉取节点历史/最新讨论。 */
export function inferV2exNodesForQuery(query: string): string[] {
  const text = cleanText(query)
  if (!text) return []

  const matchedGroups = V2EX_NODE_RULES.filter(([pattern]) => pattern.test(text)).map(
    ([, nodes]) => nodes
  )
  if (matchedGroups.length === 0) return []

  const selected: string[] = []
  const addNode = (node: string | undefined) => {
    if (node && !selected.includes(node) && selected.length < 2) {
      selected.push(node)
    }
  }

  // 第一轮优先取每组首个核心节点（使「产品/开发词 + 优惠词」能同时覆盖两个维度），第二轮补齐同组次要节点
  for (const group of matchedGroups) {
    addNode(group[0])
  }
  for (const group of matchedGroups) {
    for (let i = 1; i < group.length; i += 1) {
      addNode(group[i])
    }
  }

  return selected
}

/** 解析 V2EX 公开主题列表 JSON（/api/topics/hot.json 与 /api/topics/latest.json）。 */
export function parseV2exTopicsPayload(payload: unknown): DirectCommunityEntry[] {
  const rows = Array.isArray(payload) ? payload : []
  const items: DirectCommunityEntry[] = []

  for (const raw of rows) {
    const rec = asRecord(raw)
    const idNum = typeof rec.id === 'number' ? rec.id : Number(rec.id)
    const title = cleanText(decodeEntities(asString(rec.title)))
    const url = asString(rec.url) || (Number.isFinite(idNum) && idNum > 0 ? `https://www.v2ex.com/t/${idNum}` : '')
    if (!title || !url) continue

    const content = cleanText(stripHtml(decodeEntities(asString(rec.content))))
    const nodeTitle = cleanText(asString(asRecord(rec.node).title))
    const author = asString(asRecord(rec.member).username) || null
    const created = typeof rec.created === 'number' ? rec.created : undefined
    const publishedAt = created && created > 0 ? new Date(created * 1000).toISOString() : null
    const replies = typeof rec.replies === 'number' ? rec.replies : undefined

    items.push({
      id: String(Number.isFinite(idNum) ? idNum : url),
      platform: 'v2ex',
      sourceName: nodeTitle ? `V2EX · ${nodeTitle}` : 'V2EX',
      title,
      summary: (content || title).slice(0, 320),
      url: normalizeGlobalUrl(url),
      author,
      publishedAt,
      ...(replies !== undefined ? { replies } : {})
    })
  }

  return items
}

/** 解析 Telegram 公开频道静态预览页（https://t.me/s/<channel>）。 */
export function parseTelegramChannelHtml(html: string, channel: string): DirectCommunityEntry[] {
  const cleanChannel = channel.replace(/^@+/, '').trim()
  if (!cleanChannel || !html.trim()) return []

  const { document } = parseHTML(html)
  type ParsedElement = NonNullable<ReturnType<typeof document.querySelector>>
  const wraps = Array.from(
    document.querySelectorAll('.tgme_widget_message_wrap') as Iterable<ParsedElement>
  )
  const items: DirectCommunityEntry[] = []

  for (const wrap of wraps) {
    const msgEl = wrap.querySelector('.tgme_widget_message')
    const dataPost = msgEl?.getAttribute('data-post')?.trim() ?? ''
    const postLinkEl = wrap.querySelector('a.tgme_widget_message_date')
    const rawHref = postLinkEl?.getAttribute('href')?.trim() ?? ''
    const url =
      rawHref && /^https?:\/\/t\.me\//i.test(rawHref)
        ? normalizeGlobalUrl(rawHref)
        : dataPost
          ? `https://t.me/${dataPost}`
          : ''
    if (!url) continue

    const textEl = wrap.querySelector('.tgme_widget_message_text')
    const rawText = cleanText(decodeEntities(textEl?.textContent ?? ''))

    // 提取 Telegram 公开频道消息卡片中的附图、视频封面与外链预览图（跳过头像与表情）
    const images: string[] = []
    const seenImages = new Set<string>()
    const addTgImage = (rawCandidate: string | null | undefined): void => {
      pushEvidenceImage(images, seenImages, rawCandidate, 8)
    }

    const mediaNodes = Array.from(
      wrap.querySelectorAll(
        '.tgme_widget_message_photo_wrap, .tgme_widget_message_video_thumb, .link_preview_image, .link_preview_right_image'
      ) as Iterable<ParsedElement>
    )
    for (const mediaEl of mediaNodes) {
      const style = mediaEl.getAttribute('style') ?? ''
      for (const m of style.matchAll(/background-image\s*:\s*url\(\s*(['"]?)(https?:\/\/[^)'"\s]+)\1\s*\)/gi)) {
        addTgImage(m[2])
      }
    }
    const inlineImgs = Array.from(
      wrap.querySelectorAll('.tgme_widget_message_bubble img[src]') as Iterable<ParsedElement>
    )
    for (const imgEl of inlineImgs) {
      const cls = (imgEl.getAttribute('class') ?? '').toLowerCase()
      if (cls.includes('emoji') || imgEl.closest('.tgme_widget_message_user_photo')) continue
      addTgImage(imgEl.getAttribute('src'))
    }

    if ((!rawText || rawText.length < 8) && images.length === 0) continue

    const links = textEl
      ? extractOutboundWebLinks(textEl.innerHTML ?? '', {
          limit: 6,
          excludeHosts: ['t.me', 'telegram.me'],
          excludeUrl: url
        })
      : []

    const timeEl = wrap.querySelector('time[datetime]')
    const publishedAt = parseDate(timeEl?.getAttribute('datetime')?.trim() ?? '')

    const viewsText = wrap.querySelector('.tgme_widget_message_views')?.textContent?.trim() ?? ''
    let views: number | undefined
    const vm = viewsText.match(/^(\d+(?:\.\d+)?)\s*([KM])?$/i)
    if (vm?.[1]) {
      const n = Number(vm[1])
      const unit = vm[2]?.toUpperCase()
      if (Number.isFinite(n)) {
        views = unit === 'M' ? Math.round(n * 1_000_000) : unit === 'K' ? Math.round(n * 1_000) : Math.round(n)
      }
    }

    const effectiveText = rawText || `[附图消息 ${images.length} 张]`
    const firstLine = effectiveText.split(/\n|[。！？!?]/)[0]?.trim() ?? effectiveText
    const title = firstLine.slice(0, 110)

    items.push({
      id: dataPost || url,
      platform: 'telegram',
      sourceName: `Telegram · @${cleanChannel}`,
      title,
      summary: effectiveText.slice(0, 320),
      content: effectiveText.slice(0, 4000),
      url,
      author: cleanChannel,
      publishedAt,
      ...(views !== undefined ? { views } : {}),
      ...(images.length > 0 ? { images } : {}),
      ...(links.length > 0 ? { links } : {})
    })
  }

  return items.reverse()
}

export async function fetchV2exTopics(
  mode: 'hot' | 'latest',
  signal?: AbortSignal
): Promise<DirectCommunityEntry[]> {
  const res = await proxyFetch(
    `https://www.v2ex.com/api/topics/${mode}.json`,
    {
      headers: { 'user-agent': BROWSER_UA, accept: 'application/json' },
      signal: buildTimeout(COMMUNITY_TIMEOUT_MS, signal)
    },
    { mode: 'auto' }
  )
  if (!res.ok) throw new Error(`V2EX HTTP ${res.status}`)
  const payload = (await res.json()) as unknown
  return parseV2exTopicsPayload(payload)
}

export async function fetchV2exNodeTopics(
  nodeName: string,
  signal?: AbortSignal
): Promise<DirectCommunityEntry[]> {
  const cleanNode = nodeName.trim().toLowerCase()
  if (!cleanNode) return []
  const res = await proxyFetch(
    `https://www.v2ex.com/api/topics/show.json?node_name=${encodeURIComponent(cleanNode)}`,
    {
      headers: { 'user-agent': BROWSER_UA, accept: 'application/json' },
      signal: buildTimeout(COMMUNITY_TIMEOUT_MS, signal)
    },
    { mode: 'auto' }
  )
  if (!res.ok) throw new Error(`V2EX node ${cleanNode} HTTP ${res.status}`)
  const payload = (await res.json()) as unknown
  return parseV2exTopicsPayload(payload)
}

function classifyGeekForumUrl(
  rawUrl: string
): { platform: DirectCommunityEntry['platform']; sourceName: string } | null {
  try {
    const parsed = new URL(rawUrl)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const pathname = parsed.pathname
    if (!pathname || pathname === '/') return null

    if (host === 'linux.do' || host.endsWith('.linux.do')) {
      return { platform: 'linuxdo', sourceName: 'Linux.do' }
    }
    if (host === 'nodeseek.com' || host.endsWith('.nodeseek.com')) {
      return { platform: 'nodeseek', sourceName: 'NodeSeek' }
    }
    if (host === 'v2ex.com' || host.endsWith('.v2ex.com')) {
      if (!/^\/t\/\d+/i.test(pathname)) return null
      return { platform: 'v2ex', sourceName: 'V2EX' }
    }
    return null
  } catch {
    return null
  }
}

/** 通过 cn.bing.com 定向穿透 Linux.do / NodeSeek / V2EX 极客社区实操帖，提取精确发布日期。 */
export async function searchGeekForumsViaBing(
  query: string,
  signal?: AbortSignal
): Promise<DirectCommunityEntry[]> {
  const compactQuery = buildCompactCommunityQuery(query, 3)
  if (!compactQuery) return []

  const bingQuery = `(site:linux.do OR site:nodeseek.com OR site:v2ex.com/t) ${compactQuery}`
  const res = await proxyFetch(
    `https://cn.bing.com/search?q=${encodeURIComponent(bingQuery)}`,
    {
      headers: {
        'user-agent': BROWSER_UA,
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8'
      },
      signal: buildTimeout(GEEK_FORUM_BING_TIMEOUT_MS, signal)
    },
    { mode: 'auto' }
  )
  if (!res.ok) throw new Error(`Bing geek forums HTTP ${res.status}`)

  const html = await res.text()
  const hits = parseBingHtml(html)
  const items: DirectCommunityEntry[] = []
  const seen = new Set<string>()

  for (const hit of hits) {
    const forum = classifyGeekForumUrl(hit.url)
    if (!forum) continue

    const normalizedUrl = normalizeGlobalUrl(hit.url)
    if (seen.has(normalizedUrl)) continue
    seen.add(normalizedUrl)

    const cleanTitle =
      cleanText(
        hit.title.replace(/\s*[-–—|]\s*(?:LINUX\s*DO|Linux\.do|NodeSeek|V2EX).*$/i, '')
      ) || cleanText(hit.title)
    if (!cleanTitle) continue

    const summary = cleanText(hit.snippet || cleanTitle).slice(0, 320)
    const publishedAt =
      hit.publishedAt ?? inferExactDateFromTextOrUrl(`${hit.title} ${hit.snippet}`, hit.url)

    items.push({
      id: normalizedUrl,
      platform: forum.platform,
      sourceName: forum.sourceName,
      title: cleanTitle,
      summary,
      url: normalizedUrl,
      author: null,
      publishedAt
    })
    if (items.length >= 12) break
  }

  return items
}

export async function fetchNodeSeekEntries(signal?: AbortSignal): Promise<DirectCommunityEntry[]> {
  const res = await proxyFetch(
    'https://rss.nodeseek.com/',
    {
      headers: {
        'user-agent': BROWSER_UA,
        accept: 'application/rss+xml, application/xml, text/xml'
      },
      signal: buildTimeout(COMMUNITY_TIMEOUT_MS, signal)
    },
    { mode: 'auto' }
  )
  if (!res.ok) throw new Error(`NodeSeek RSS HTTP ${res.status}`)
  const xml = await res.text()
  const feedItems = parseFeed(xml, 35)
  return feedItems.map((entry) => {
    const cleanSummary = cleanText(entry.content || entry.title).slice(0, 320)
    return {
      id: entry.url,
      platform: 'nodeseek' as const,
      sourceName: 'NodeSeek',
      title: cleanText(entry.title),
      summary: cleanSummary,
      url: normalizeGlobalUrl(entry.url),
      author: entry.author,
      publishedAt: entry.publishedAt ?? inferExactDateFromTextOrUrl(cleanSummary, entry.url)
    }
  })
}

export async function fetchTelegramChannelEntries(
  channel: string,
  signal?: AbortSignal,
  postId?: string
): Promise<DirectCommunityEntry[]> {
  const cleanChannel = channel.replace(/^@+/, '').trim()
  if (!cleanChannel) return []
  const targetUrl =
    postId && /^\d+$/.test(postId)
      ? `https://t.me/s/${encodeURIComponent(cleanChannel)}/${postId}`
      : `https://t.me/s/${encodeURIComponent(cleanChannel)}`
  const res = await proxyFetch(
    targetUrl,
    {
      headers: { 'user-agent': BROWSER_UA, accept: 'text/html' },
      signal: buildTimeout(COMMUNITY_TIMEOUT_MS, signal)
    },
    { mode: 'auto' }
  )
  if (!res.ok) throw new Error(`Telegram @${cleanChannel} HTTP ${res.status}`)
  const html = await res.text()
  return parseTelegramChannelHtml(html, cleanChannel)
}

/** 从 V2EX（热榜/最新/精准节点）、NodeSeek 与 Linux.do 免登录公开源实时召回高信噪一手讨论。 */
export async function searchDirectZhCommunities(
  query: string,
  signal?: AbortSignal
): Promise<KeywordSearchItem[]> {
  if (process.env.NODE_ENV === 'test') return []
  const tokens = cleanText(query)
    .split(/\s+/)
    .filter((t) => t.length >= 2)
  if (tokens.length === 0) return []

  const matchedNodes = inferV2exNodesForQuery(query)
  const settled = await Promise.allSettled([
    ...matchedNodes.map((node) => fetchV2exNodeTopics(node, signal)),
    searchGeekForumsViaBing(query, signal),
    fetchV2exTopics('hot', signal),
    fetchV2exTopics('latest', signal),
    fetchNodeSeekEntries(signal)
  ])

  const pool: DirectCommunityEntry[] = []
  for (const res of settled) {
    if (res.status === 'fulfilled') {
      pool.push(...res.value)
    }
  }

  const seen = new Set<string>()
  const out: KeywordSearchItem[] = []
  for (const entry of pool) {
    if (seen.has(entry.url)) continue
    const combined = cleanText(`${entry.title} ${entry.summary}`)
    if (!combined || isHardNoise(combined)) continue
    if (!matchesQueryRelevance(combined, tokens).relevant) continue
    seen.add(entry.url)
    out.push({
      id: makeItemId('zh_guides', entry.url),
      channel: 'zh_guides',
      sourceName: entry.sourceName,
      region: 'domestic',
      title: entry.title,
      zhBrief: null,
      summary: entry.summary,
      url: entry.url,
      author: entry.author,
      publishedAt: entry.publishedAt,
      metrics: {
        ...(entry.replies !== undefined ? { comments: entry.replies } : {})
      },
      isAdOrReseller: /推广|交易|二手|水深火热/.test(entry.sourceName) || isResellerOrAd(combined),
      tags: extractTagsFromText(combined)
    })
    if (out.length >= 10) break
  }

  return out
}
