import { randomUUID } from 'node:crypto'
import type {
  XBloggerDigestHighlight,
  XBloggerDigestPreset,
  XBloggerDigestView,
  XBloggerFeedMode,
  XBloggerPostView,
  XBloggerTimeRange
} from '@goodnews/contracts'
import { extractJson } from '../diagnosis/parser.js'
import type { LlmClient } from '../llm/client.js'

const DIGEST_TIMEOUT_MS = 35_000
const BRIEF_TIMEOUT_MS = 20_000
const MAX_SAMPLE_POSTS = 28
const MAX_EN_BRIEFS = 16

const DIGEST_SYSTEM_PROMPT = `You summarize a curated batch of recent X (Twitter) posts from followed bloggers into concise Simplified Chinese highlights.

Rules:
1. Cluster related posts into 2-6 high-signal topics (e.g. AI free-tier/promos, new model drops, coding tools, risk/ban alerts, policy shifts).
2. Group posts from multiple bloggers discussing the same event into one highlight item; list their exact @handles in "bloggers".
3. Write "summary" (1-2 tight sentences <= 90 chars) and each highlight's "summary" (<= 95 chars) in crisp, plain Chinese with concrete facts, dates, prices, or actions mentioned in the posts.
4. Every entry in "urls" MUST be copied verbatim from the provided post URLs (1-3 best source URLs per highlight). Never invent URLs or facts not in the posts.
5. Never use ASCII double quotes (") inside string values; use 「」 instead.
6. Output strict JSON only:
{
  "summary": "overall takeaway in <= 90 Chinese chars",
  "highlights": [
    {
      "topic": "4-14 chars topic title",
      "tag": "optional 2-6 char category like 羊毛/AI工具/新模型/风控预警/时政",
      "summary": "crisp factual Chinese summary <= 95 chars",
      "bloggers": ["@handle1"],
      "urls": ["https://x.com/..."]
    }
  ]
}`

const BRIEF_SYSTEM_PROMPT = `Translate each English X post into one crisp Simplified Chinese sentence (<= 45 chars), keeping product names, prices, dates, and key takeaways accurate. Never use ASCII double quotes (").
Return strict JSON only: {"briefs":[{"id":"<postId>","zhBrief":"<Chinese 1-liner>"}]}.`

const DIGEST_PRESET_INSTRUCTIONS: Record<Exclude<XBloggerDigestPreset, 'auto'>, string> = {
  deals:
    'Preset Focus (DEALS): Prioritize AI free tiers, student/promo links, low-cost subscription tricks, invite codes, and actionable tutorials. Ignore casual chatter.',
  releases:
    'Preset Focus (RELEASES): Prioritize newly released LLMs/AI coding tools, open-source repos, API updates, and concrete benchmarks.',
  pitfalls:
    'Preset Focus (PITFALLS): Prioritize account ban alerts, payment/IP risk controls, quota revocations, outages, and security warnings.'
}

function buildDigestSystemPrompt(
  digestPreset?: XBloggerDigestPreset,
  customPrompt?: string
): string {
  const parts = [DIGEST_SYSTEM_PROMPT]
  if (digestPreset && digestPreset !== 'auto') {
    parts.push(DIGEST_PRESET_INSTRUCTIONS[digestPreset])
  }
  const cleanCustom = customPrompt?.trim().replace(/"/g, "'").slice(0, 220).trim()
  if (cleanCustom) {
    parts.push(
      `User extra focus instruction (follow strictly while keeping valid JSON schema): ${cleanCustom}`
    )
  }
  return parts.join('\n\n')
}

function isEnglishDominant(text: string): boolean {
  const clean = text.replace(/https?:\/\/\S+/g, '').trim()
  if (clean.length < 15) return false
  const cjk = (clean.match(/[\u4e00-\u9fff]/g) ?? []).length
  const latin = (clean.match(/[A-Za-z]/g) ?? []).length
  return latin >= 18 && cjk < 4
}

function samplePostsForDigest(posts: XBloggerPostView[]): XBloggerPostView[] {
  const perBlogger = new Map<string, number>()
  const picked: XBloggerPostView[] = []

  const ranked = [...posts].sort((a, b) => {
    const scoreA = (a.metrics.likes ?? 0) + (a.metrics.retweets ?? 0) * 2
    const scoreB = (b.metrics.likes ?? 0) + (b.metrics.retweets ?? 0) * 2
    const timeA = a.publishedAt ? Date.parse(a.publishedAt) : 0
    const timeB = b.publishedAt ? Date.parse(b.publishedAt) : 0
    if (Math.abs(timeB - timeA) > 48 * 3_600_000) return timeB - timeA
    return scoreB - scoreA
  })

  for (const post of ranked) {
    const key = post.bloggerHandle.toLowerCase()
    const count = perBlogger.get(key) ?? 0
    if (count >= 4) continue
    perBlogger.set(key, count + 1)
    picked.push(post)
    if (picked.length >= MAX_SAMPLE_POSTS) break
  }
  return picked
}

function buildFallbackDigest(params: {
  posts: XBloggerPostView[]
  mode: XBloggerFeedMode
  timeRange: XBloggerTimeRange
  digestPreset?: XBloggerDigestPreset
  accountId: string | null
  groupName: string | null
}): XBloggerDigestView {
  const { posts, mode, timeRange, digestPreset, accountId, groupName } = params
  const byBlogger = new Map<string, XBloggerPostView[]>()
  for (const post of posts) {
    const key = post.bloggerHandle
    const arr = byBlogger.get(key) ?? []
    arr.push(post)
    byBlogger.set(key, arr)
  }

  const highlights: XBloggerDigestHighlight[] = []
  for (const [handle, list] of [...byBlogger.entries()].slice(0, 5)) {
    const top = list[0]!
    highlights.push({
      topic: `@${handle} · ${list.length} 条动态`,
      summary: (top.zhBrief || top.title).slice(0, 95),
      bloggers: [`@${handle}`],
      urls: list.slice(0, 2).map((p) => p.url)
    })
  }

  return {
    id: randomUUID(),
    mode,
    timeRange,
    ...(digestPreset ? { digestPreset } : {}),
    accountId,
    groupName,
    summary:
      posts.length > 0
        ? `共汇总 ${byBlogger.size} 位博主的 ${posts.length} 条近期推文，可按要点卡片直达原帖或一键核实。`
        : '当前条件下暂无可汇总的博主推文。',
    highlights,
    postCount: posts.length,
    bloggerCount: byBlogger.size,
    createdAt: new Date().toISOString()
  }
}

async function translateEnglishBriefs(
  llm: Pick<LlmClient, 'hasApiKey' | 'complete'>,
  posts: XBloggerPostView[],
  signal?: AbortSignal
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const targets = posts
    .filter((p) => !p.zhBrief && isEnglishDominant(p.summary || p.title))
    .slice(0, MAX_EN_BRIEFS)
  if (targets.length === 0) return out

  try {
    const payload = targets.map((p) => ({
      id: p.id,
      author: `@${p.bloggerHandle}`,
      text: (p.summary || p.title).replace(/"/g, "'").slice(0, 220)
    }))
    const timeout = AbortSignal.timeout(BRIEF_TIMEOUT_MS)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
    const raw = await llm.complete(
      [
        { role: 'system', content: BRIEF_SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(payload) }
      ],
      combined
    )
    const parsed = extractJson(raw) as {
      briefs?: Array<{ id?: unknown; zhBrief?: unknown }>
    } | null
    const validIds = new Set(targets.map((t) => t.id))
    for (const item of parsed?.briefs ?? []) {
      const id = typeof item.id === 'string' ? item.id : ''
      const brief = typeof item.zhBrief === 'string' ? item.zhBrief.trim() : ''
      if (id && validIds.has(id) && brief) {
        out.set(id, brief.slice(0, 80))
      }
    }
  } catch {
    // 翻译超时或解析失败时静默保留英文原文
  }
  return out
}

/** 使用配置大模型为博主推文生成结构化要点汇总与英文短评翻译。 */
export async function summarizeBloggerPosts(
  llm: Pick<LlmClient, 'hasApiKey' | 'complete'> | undefined,
  params: {
    posts: XBloggerPostView[]
    mode: XBloggerFeedMode
    timeRange: XBloggerTimeRange
    digestPreset?: XBloggerDigestPreset
    customPrompt?: string
    accountId: string | null
    groupName: string | null
    signal?: AbortSignal
  }
): Promise<{
  digest: XBloggerDigestView
  translatedBriefs: Map<string, string>
  warning?: string
}> {
  const { posts, mode, timeRange, digestPreset, customPrompt, accountId, groupName, signal } =
    params
  const fallback = buildFallbackDigest({
    posts,
    mode,
    timeRange,
    ...(digestPreset ? { digestPreset } : {}),
    accountId,
    groupName
  })

  if (!llm?.hasApiKey() || posts.length === 0) {
    return {
      digest: fallback,
      translatedBriefs: new Map(),
      ...(posts.length > 0 && !llm?.hasApiKey() ? { warning: '未配置大模型，已生成规则统计摘要' } : {})
    }
  }

  const sampled = samplePostsForDigest(posts)
  const validUrls = new Set(posts.map((p) => p.url))
  const distinctBloggers = new Set(posts.map((p) => p.bloggerHandle.toLowerCase())).size

  const mainDigestPromise = (async (): Promise<{
    summary?: string
    highlights?: XBloggerDigestHighlight[]
    warning?: string
  }> => {
    try {
      const compact = sampled.map((p) => ({
        author: `@${p.bloggerHandle}`,
        name: p.bloggerName,
        type: p.postType,
        likes: p.metrics.likes ?? 0,
        date: p.publishedAt?.slice(0, 10) ?? null,
        text: (p.summary || p.title).replace(/"/g, "'").slice(0, 320),
        ...(p.quotedText ? { quoted: p.quotedText.replace(/"/g, "'").slice(0, 160) } : {}),
        url: p.url
      }))

      const systemPrompt = buildDigestSystemPrompt(digestPreset, customPrompt)
      const timeout = AbortSignal.timeout(DIGEST_TIMEOUT_MS)
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
      const raw = await llm.complete(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Mode: ${mode}\nTimeRange: ${timeRange}\nPosts:\n${JSON.stringify(compact)}` }
        ],
        combined
      )

      const parsed = extractJson(raw) as {
        summary?: unknown
        highlights?: Array<{
          topic?: unknown
          tag?: unknown
          summary?: unknown
          bloggers?: unknown[]
          urls?: unknown[]
        }>
      } | null

      const highlights: XBloggerDigestHighlight[] = []
      for (const h of parsed?.highlights ?? []) {
        const topic = typeof h.topic === 'string' ? h.topic.trim() : ''
        const summary = typeof h.summary === 'string' ? h.summary.trim() : ''
        if (!topic || !summary) continue
        const urlsRaw = Array.isArray(h.urls)
          ? h.urls.filter((u): u is string => typeof u === 'string')
          : []
        const groundedUrls = urlsRaw.filter((u) => validUrls.has(u)).slice(0, 3)
        if (groundedUrls.length === 0) continue
        const bloggersRaw = Array.isArray(h.bloggers) ? h.bloggers : []
        const bloggers = bloggersRaw
          .map((b) => `@${String(b).trim().replace(/^@+/, '')}`)
          .filter((b) => b.length > 1)
        const tag = typeof h.tag === 'string' && h.tag.trim() ? h.tag.trim().slice(0, 12) : undefined
        highlights.push({
          topic: topic.slice(0, 36),
          summary: summary.slice(0, 160),
          bloggers,
          urls: groundedUrls,
          ...(tag ? { tag } : {})
        })
      }

      const summaryText = typeof parsed?.summary === 'string' ? parsed.summary.trim() : ''
      return {
        ...(summaryText ? { summary: summaryText.slice(0, 220) } : {}),
        ...(highlights.length > 0 ? { highlights } : {})
      }
    } catch (error) {
      return {
        warning: `AI 汇总降级为规则摘要（${error instanceof Error ? error.message : '请求失败'}）`
      }
    }
  })()

  const [mainRes, translatedBriefs] = await Promise.all([
    mainDigestPromise,
    translateEnglishBriefs(llm, sampled, signal)
  ])

  const digest: XBloggerDigestView = {
    id: randomUUID(),
    mode,
    timeRange,
    ...(digestPreset ? { digestPreset } : {}),
    accountId,
    groupName,
    summary: mainRes.summary || fallback.summary,
    highlights: mainRes.highlights ?? fallback.highlights,
    postCount: posts.length,
    bloggerCount: distinctBloggers,
    createdAt: new Date().toISOString()
  }

  return {
    digest,
    translatedBriefs,
    ...(mainRes.warning ? { warning: mainRes.warning } : {})
  }
}
