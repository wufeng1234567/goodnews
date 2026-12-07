import { asArray, asRecord, asString } from '../collectors/base.js'
import type { UiBlock } from './events.js'
import type { ToolOutcome } from './tools.js'

const MAX_TOOL_CONTEXT_CHARS = 14_000
const MAX_GENERIC_STRING_CHARS = 400
const MAX_GENERIC_ARRAY_ITEMS = 15

function clip(value: unknown, max: number): string {
  const text = asString(value)
  return text.length > max ? text.slice(0, max) : text
}

function clipNullable(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed
}

function toDateStr(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, 10) : null
}

function compactGenericValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'string') return clip(value, MAX_GENERIC_STRING_CHARS)
  if (depth >= 6) return null

  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_GENERIC_ARRAY_ITEMS)
      .map((item) => compactGenericValue(item, depth + 1))
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        out[key] = compactGenericValue(entry, depth + 1)
      }
    }
    return out
  }

  return String(value).slice(0, MAX_GENERIC_STRING_CHARS)
}

function digestSearchReport(payload: Record<string, unknown>): Record<string, unknown> {
  const report = asRecord(payload.report)
  const rawItems = asArray(report.items).map(asRecord)
  const prioritized = [
    ...rawItems.filter((item) => item.isAdOrReseller !== true),
    ...rawItems.filter((item) => item.isAdOrReseller === true)
  ].slice(0, 15)

  const methods = asArray(report.methods)
    .slice(0, 5)
    .map((entry) => {
      const method = asRecord(entry)
      return {
        title: clip(method.title, 160),
        product: clip(method.product, 100),
        regionOrChannel: clip(method.regionOrChannel, 100),
        howTo: clip(method.howTo, 400),
        caveat: clip(method.caveat, 240),
        sourceUrls: asArray(method.sourceUrls)
          .filter((u): u is string => typeof u === 'string' && u.length > 0)
          .slice(0, 6)
      }
    })

  const items = prioritized.map((item, index) => ({
    i: index + 1,
    channel: asString(item.channel),
    sourceName: asString(item.sourceName),
    date: toDateStr(item.publishedAt),
    author: typeof item.author === 'string' ? item.author : null,
    title: clip(item.title, 200),
    zhBrief: clipNullable(item.zhBrief, 200),
    text: clip(item.summary, 200),
    url: asString(item.url)
  }))

  return {
    query: asString(report.query),
    scope: asString(report.scope),
    timeRange: asString(report.timeRange),
    intent: asString(report.intent),
    xStatus: asString(report.xStatus),
    warnings: asArray(report.warnings).slice(0, 10),
    summary: clip(report.summary, 800),
    methods,
    items
  }
}

function digestHotList(payload: Record<string, unknown>): Record<string, unknown> {
  const items = asArray(payload.items)
    .slice(0, 15)
    .map((entry, index) => {
      const item = asRecord(entry)
      return {
        i: index + 1,
        sourceName: asString(item.sourceName) || asString(item.source),
        date: toDateStr(item.publishedAt),
        title: clip(item.title, 200),
        zhBrief: clipNullable(item.zhBrief, 200),
        text: clip(item.summary, 220),
        url: asString(item.url),
        ...(typeof item.score === 'number' ? { score: item.score } : {})
      }
    })

  return {
    scope: asString(payload.scope) || 'domestic',
    category: clipNullable(payload.category, 60),
    keyword: asString(payload.keyword),
    warnings: asArray(payload.warnings).slice(0, 10),
    items
  }
}

function digestBloggerDigest(payload: Record<string, unknown>): Record<string, unknown> {
  const digest = asRecord(payload.digest)
  const highlights = asArray(digest.highlights)
    .slice(0, 6)
    .map((entry) => {
      const h = asRecord(entry)
      return {
        topic: clip(h.topic, 120),
        summary: clip(h.summary, 240),
        bloggers: asArray(h.bloggers).slice(0, 8),
        urls: asArray(h.urls).slice(0, 5),
        ...(typeof h.tag === 'string' ? { tag: h.tag } : {})
      }
    })

  const posts = asArray(payload.posts)
    .slice(0, 12)
    .map((entry) => {
      const post = asRecord(entry)
      return {
        author: asString(post.bloggerHandle),
        date: toDateStr(post.publishedAt),
        postType: asString(post.postType),
        brief: clip(asString(post.zhBrief) || asString(post.title), 200),
        text: clip(post.summary, 220),
        quoted: clipNullable(post.quotedText, 120),
        url: asString(post.url)
      }
    })

  return {
    digest: {
      mode: asString(digest.mode),
      timeRange: asString(digest.timeRange),
      digestPreset: asString(digest.digestPreset),
      summary: clip(digest.summary, 800),
      highlights
    },
    posts
  }
}

function digestDiagnosisCard(payload: Record<string, unknown>): Record<string, unknown> {
  const card = asRecord(payload.card)
  const points = asArray(card.points)
    .slice(0, 10)
    .map((entry) => {
      const pt = asRecord(entry)
      return {
        sourceName: asString(pt.sourceName),
        sourceIdentity: asString(pt.sourceIdentity),
        relation: asString(pt.relation),
        publishedAt: typeof pt.publishedAt === 'string' ? pt.publishedAt : null,
        summary: clip(pt.summary, 240),
        excerpt: clip(pt.excerpt, 180),
        url: asString(pt.url)
      }
    })

  return {
    headline: clip(card.headline, 240),
    ...(typeof card.analysisSummary === 'string'
      ? { analysisSummary: clip(card.analysisSummary, 600) }
      : {}),
    keyFacts: asArray(card.keyFacts)
      .slice(0, 10)
      .map((fact) => clip(fact, 200)),
    understanding: clip(card.understanding, 400),
    notFound: asArray(card.notFound)
      .slice(0, 10)
      .map((item) => clip(item, 200)),
    contradictions: asArray(card.contradictions).slice(0, 6),
    points,
    evidenceCount: asArray(card.evidence).length
  }
}

function digestCommentTable(payload: Record<string, unknown>): Record<string, unknown> {
  const rows = asArray(payload.rows)
    .slice(0, 25)
    .map((entry) => {
      const row = asRecord(entry)
      return {
        likes: typeof row.likes === 'number' ? row.likes : 0,
        replies: typeof row.replies === 'number' ? row.replies : 0,
        text: clip(row.text, 160)
      }
    })

  return {
    contentId: asString(payload.contentId),
    title: clip(payload.title, 200),
    url: asString(payload.url),
    total: typeof payload.total === 'number' ? payload.total : 0,
    rows
  }
}

function digestWikiCard(payload: Record<string, unknown>): Record<string, unknown> {
  const entries = asArray(payload.entries)
    .slice(0, 6)
    .map((item) => {
      const entry = asRecord(item)
      return {
        source: asString(entry.source),
        status: asString(entry.status),
        title: clip(entry.title, 160),
        url: asString(entry.url),
        summary: clip(entry.summary, 400)
      }
    })

  return {
    keyword: asString(payload.keyword),
    entries
  }
}

function digestAnswerBlock(
  toolName: string,
  payload: Record<string, unknown>
): Record<string, unknown> {
  const hasPage = typeof payload.page === 'object' && payload.page !== null
  if (!hasPage && toolName !== 'read_webpage') {
    return compactGenericValue(payload) as Record<string, unknown>
  }

  const page = asRecord(payload.page)
  const links = asArray(page.links)
    .slice(0, 8)
    .map((entry) => {
      const link = asRecord(entry)
      return { text: clip(link.text, 120), url: asString(link.url) }
    })
    .filter((link) => Boolean(link.url))

  return {
    text: clip(payload.text, 1_200),
    page: {
      title: clipNullable(page.title, 200),
      url: asString(page.url),
      publishedAt: typeof page.publishedAt === 'string' ? page.publishedAt : null,
      content: clip(page.content, 3_500),
      links
    }
  }
}

function digestBlock(
  toolName: string,
  block: UiBlock
): { type: string; payload: Record<string, unknown> } {
  const payload = asRecord(block.payload)
  switch (block.type) {
    case 'search_report':
      return { type: block.type, payload: digestSearchReport(payload) }
    case 'hot_list':
      return { type: block.type, payload: digestHotList(payload) }
    case 'blogger_digest':
      return { type: block.type, payload: digestBloggerDigest(payload) }
    case 'diagnosis_card':
      return { type: block.type, payload: digestDiagnosisCard(payload) }
    case 'comment_table':
      return { type: block.type, payload: digestCommentTable(payload) }
    case 'wiki_card':
      return { type: block.type, payload: digestWikiCard(payload) }
    case 'answer':
      return { type: block.type, payload: digestAnswerBlock(toolName, payload) }
    default:
      return {
        type: block.type,
        payload: compactGenericValue(payload) as Record<string, unknown>
      }
  }
}

function collectListCandidates(
  blocks: Array<{ type: string; payload: Record<string, unknown> }>
): unknown[][] {
  const lists: unknown[][] = []
  for (const block of blocks) {
    const p = block.payload
    if (Array.isArray(p.items)) lists.push(p.items)
    if (Array.isArray(p.posts)) lists.push(p.posts)
    if (Array.isArray(p.rows)) lists.push(p.rows)
    if (Array.isArray(p.points)) lists.push(p.points)
    if (Array.isArray(p.methods)) lists.push(p.methods)
    if (Array.isArray(p.entries)) lists.push(p.entries)
    if (p.digest && typeof p.digest === 'object') {
      const digest = p.digest as Record<string, unknown>
      if (Array.isArray(digest.highlights)) lists.push(digest.highlights)
    }
  }
  return lists
}

function trimLongestList(lists: unknown[][], minLength: number): boolean {
  let target: unknown[] | null = null
  for (const list of lists) {
    if (list.length > minLength && (!target || list.length > target.length)) {
      target = list
    }
  }
  if (!target) return false
  target.pop()
  return true
}

function shrinkNarrativeStrings(
  blocks: Array<{ type: string; payload: Record<string, unknown> }>
): boolean {
  let changed = false
  for (const block of blocks) {
    const p = block.payload
    for (const key of ['summary', 'analysisSummary', 'understanding', 'text']) {
      const value = p[key]
      if (typeof value === 'string' && value.length > 240) {
        p[key] = value.slice(0, Math.floor(value.length * 0.7))
        changed = true
      }
    }
    if (typeof p.page === 'object' && p.page !== null) {
      const page = p.page as Record<string, unknown>
      if (typeof page.content === 'string' && page.content.length > 400) {
        page.content = page.content.slice(0, Math.floor(page.content.length * 0.7))
        changed = true
      }
    }
  }
  return changed
}

/**
 * 将工具执行结果精简序列化后回传给模型。
 * 严格控制在 14,000 字符以内，同时保留核心 URL、标题、日期与正文线索。
 */
export function serializeToolOutcomeForLlm(toolName: string, outcome: ToolOutcome): string {
  const blocks = outcome.blocks.map((block) => digestBlock(toolName, block))
  const envelope: {
    ok: boolean
    summary: string
    error?: string
    blocks: Array<{ type: string; payload: Record<string, unknown> }>
  } = {
    ok: outcome.ok,
    summary: clip(outcome.summary, 1_000),
    ...(outcome.error ? { error: clip(outcome.error.message, 300) } : {}),
    blocks
  }

  let json = JSON.stringify(envelope)
  if (json.length <= MAX_TOOL_CONTEXT_CHARS) return json

  const lists = collectListCandidates(blocks)
  while (json.length > MAX_TOOL_CONTEXT_CHARS && trimLongestList(lists, 1)) {
    json = JSON.stringify(envelope)
  }

  while (json.length > MAX_TOOL_CONTEXT_CHARS && shrinkNarrativeStrings(blocks)) {
    json = JSON.stringify(envelope)
  }

  while (json.length > MAX_TOOL_CONTEXT_CHARS && trimLongestList(lists, 0)) {
    json = JSON.stringify(envelope)
  }

  if (json.length <= MAX_TOOL_CONTEXT_CHARS) return json

  return JSON.stringify({
    ok: envelope.ok,
    summary: clip(outcome.summary, 1_000),
    note: '工具返回体量较大，核心明细已展示在界面卡片中'
  })
}
