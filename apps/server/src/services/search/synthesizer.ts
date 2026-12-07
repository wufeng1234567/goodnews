import type {
  KeywordSearchFocusPreset,
  KeywordSearchIntent,
  KeywordSearchItem,
  KeywordSearchMethod,
  KeywordSearchMethodSource
} from '@goodnews/contracts'
import { extractJson } from '../diagnosis/parser.js'
import type { LlmClient } from '../llm/client.js'

const SYNTHESIS_TIMEOUT_MS = 45_000
const BRIEF_FILL_TIMEOUT_MS = 22_000
const MAX_SAMPLE = 24
const MAX_METHODS = 5
const MAX_SOURCES_PER_METHOD = 3

const DEALS_SYNTHESIS_PROMPT = `You are a sharp, zero-fluff Chinese editor distilling actionable deals, region pricing, verification methods, and policy/ban alerts.
Each item is [index] channel | sourceName | adFlag | date | body.
STRICT QUALITY BAR:
1. Summary MUST be 1-2 crisp Chinese sentences (<= 90 chars) directly summarizing the best concrete deals/prices/risks found.
2. Prioritize concrete, currently actionable hacks/discounts/region pricing (e.g. HK/JP/TR pricing, student/eligibility bypasses, official course promos, simulator trial stacking) AND recent privilege revocation/ban warnings (e.g. Dec 1 restrictions, reverse-SMS locks).
3. DO NOT waste method slots on generic well-known baseline facts like "Google AI Studio free web chat", "Gemini Tasks free rollout", or "free third-party API lists" when concrete offers/warnings exist, UNLESS user explicitly asked for APIs.
4. Output ONLY 3 to 5 genuinely distinct high-value methods (never pad with off-topic chatter). Cite 1 to 3 strongest [index] values per method (max 3).
5. Put ONLY explicit paid middlemen/reseller/account-shop ads (e.g. 代过, 代充, 小店, 发卡网, 加微/私信购买) OR prompt-guide lead magnets (e.g. "Gemini Mastery guide") into "resellerIndexes". NEVER put free community walkthroughs, emulator/script tutorials, official student promos, or policy/ban alerts into "resellerIndexes".
6. Never use ASCII double quotes (") inside string values; use 「」 instead.

Return STRICT JSON only (no markdown fences):
{
  "summary": "1-2 concise Chinese sentences (<= 90 chars)",
  "methods": [
    {
      "title": "crisp method title (<= 18 chars)",
      "product": "Gemini / Google AI Pro / ChatGPT / ...",
      "regionOrChannel": "e.g. 港区优惠 / 日区学生 / Google 课程 / 12月新政预警",
      "howTo": "exact region, price, steps, or alert detail (<= 85 chars)",
      "caveat": "risk, eligibility, or expiry note (<= 45 chars, empty if none)",
      "sourceIndexes": [0, 2]
    }
  ],
  "resellerIndexes": []
}`

const GENERAL_SYNTHESIS_PROMPT = `You are a sharp, zero-fluff Chinese tech editor distilling multi-source search results.
STRICT QUALITY BAR:
1. Summary MUST be 1-2 crisp Chinese sentences (<= 90 chars) directly summarizing the real signal for the user's query.
2. Output ONLY 3 to 5 genuinely distinct, high-signal takeaways directly relevant to ALL user keywords (drop tangential repos, stale chatter, or jokes/memes).
3. Cite 1 to 3 strongest [index] values per takeaway in "sourceIndexes" (max 3). Mark reseller/ad items in "resellerIndexes".
4. Never use ASCII double quotes (") inside string values; use 「」 instead.

Return STRICT JSON only (no markdown fences):
{
  "summary": "1-2 concise Chinese sentences (<= 90 chars)",
  "methods": [
    {
      "title": "crisp takeaway title (<= 18 chars)",
      "product": "brand or subtopic",
      "regionOrChannel": "channel / track",
      "howTo": "concrete fact, change, or practical takeaway (<= 85 chars)",
      "caveat": "limit or risk (<= 45 chars, empty if none)",
      "sourceIndexes": [0]
    }
  ],
  "resellerIndexes": []
}`

const BRIEF_PROMPT = `Translate each numbered English item into a crisp 18-32 Chinese character summary strictly based on the text. Never use ASCII double quotes ("). Output STRICT JSON only: {"briefs":[{"i":0,"brief":"..."}]}`

const FOCUS_ANGLE_PROMPTS: Record<
  Exclude<KeywordSearchFocusPreset, 'auto'>,
  { base: 'deals' | 'general'; instruction: string }
> = {
  deals: {
    base: 'deals',
    instruction:
      'Focus Angle (DEALS): Prioritize free quotas, student/educator discounts, regional pricing differences, official promos, and concrete step-by-step claiming paths.'
  },
  learn: {
    base: 'general',
    instruction:
      'Focus Angle (LEARN): Prioritize official documentation, actively maintained GitHub repos/roadmaps, classic books/courses, and community-vetted high-signal tutorials (HN/Reddit/independent dev blogs). Explicitly ignore SEO content farms and paid course-lead spam. Organize takeaways as actionable learning steps or curated resources with clear prerequisites and pitfalls.'
  },
  pitfalls: {
    base: 'general',
    instruction:
      'Focus Angle (PITFALLS): Prioritize ban waves, risk-control triggers, card declines, fake resellers, privilege revocations, and concrete risk-avoidance steps.'
  },
  alternatives: {
    base: 'general',
    instruction:
      'Focus Angle (ALTERNATIVES): Compare official tiers against open-weight models, free-tier APIs, regional/domestic substitutes, and concrete quota or capability tradeoffs.'
  },
  tech_updates: {
    base: 'general',
    instruction:
      'Focus Angle (TECH_UPDATES): Prioritize new model/tool launches, pricing/quota adjustments, real benchmark outcomes, and practical developer workflows.'
  }
}

function buildSynthesisSystemPrompt(
  intent: KeywordSearchIntent,
  focusPreset?: KeywordSearchFocusPreset,
  customPrompt?: string
): string {
  const effectivePreset =
    focusPreset && focusPreset !== 'auto' ? focusPreset : intent === 'learn' ? 'learn' : null
  const presetSpec = effectivePreset ? FOCUS_ANGLE_PROMPTS[effectivePreset] : null
  const useDealsBase = presetSpec ? presetSpec.base === 'deals' : intent === 'deals'
  const parts = [useDealsBase ? DEALS_SYNTHESIS_PROMPT : GENERAL_SYNTHESIS_PROMPT]
  if (presetSpec) parts.push(presetSpec.instruction)

  const cleanCustom = customPrompt?.trim().replace(/"/g, "'").slice(0, 220).trim()
  if (cleanCustom) {
    parts.push(
      `User extra angle instruction (follow strictly while keeping valid JSON schema): ${cleanCustom}`
    )
  }
  return parts.join('\n\n')
}

export type SynthesisOutput = {
  summary: string
  methods: KeywordSearchMethod[]
  resellerUrls: Set<string>
  briefByUrl: Map<string, string>
}

export function formatMethodSourceLabel(item: KeywordSearchItem): string {
  if (item.channel === 'x') {
    const handle = item.author?.replace(/^@+/, '').trim()
    return handle ? `X @${handle}` : 'X 推文'
  }
  if (item.channel === 'domestic_news') {
    return item.author || item.sourceName.replace(/^国内新闻\s*·\s*/, '').trim() || '国内新闻'
  }
  if (item.channel === 'zh_guides') {
    return item.sourceName.replace(/^中文攻略\s*·\s*/, '').trim() || '中文攻略'
  }
  if (item.channel === 'github') {
    const shortRepo = item.title.split('/').pop()?.trim() || item.title
    return shortRepo.slice(0, 32) || 'GitHub'
  }
  if (item.channel === 'reddit') {
    return item.sourceName || 'Reddit'
  }
  if (item.channel === 'web') {
    return item.sourceName.replace(/^AI 联网\s*·\s*/, '').trim() || 'AI 联网'
  }
  if (item.channel === 'bilibili') {
    return item.author ? `B站 · ${item.author}` : 'B站视频'
  }
  return 'HN 讨论'
}

export function groundMethods(
  rawMethods: unknown,
  sampled: KeywordSearchItem[]
): KeywordSearchMethod[] {
  if (!Array.isArray(rawMethods)) return []
  const out: KeywordSearchMethod[] = []

  for (const entry of rawMethods) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const title = typeof rec.title === 'string' ? rec.title.trim() : ''
    const howTo = typeof rec.howTo === 'string' ? rec.howTo.trim() : ''
    if (!title || !howTo) continue

    const indexes = Array.isArray(rec.sourceIndexes) ? rec.sourceIndexes : []
    const sources: KeywordSearchMethodSource[] = []
    const seen = new Set<string>()
    for (const rawIdx of indexes) {
      const idx = typeof rawIdx === 'number' ? rawIdx : Number(rawIdx)
      if (!Number.isInteger(idx) || idx < 0 || idx >= sampled.length) continue
      const item = sampled[idx]
      if (item && !seen.has(item.url)) {
        seen.add(item.url)
        sources.push({ label: formatMethodSourceLabel(item), url: item.url })
        if (sources.length >= MAX_SOURCES_PER_METHOD) break
      }
    }
    if (sources.length === 0) continue

    out.push({
      title: title.slice(0, 48),
      product:
        typeof rec.product === 'string' && rec.product.trim()
          ? rec.product.trim().slice(0, 32)
          : 'AI',
      regionOrChannel:
        typeof rec.regionOrChannel === 'string' && rec.regionOrChannel.trim()
          ? rec.regionOrChannel.trim().slice(0, 40)
          : '公开渠道',
      howTo: howTo.slice(0, 180),
      caveat: typeof rec.caveat === 'string' ? rec.caveat.trim().slice(0, 90) : '',
      sourceUrls: sources.map((s) => s.url),
      sources
    })
    if (out.length >= MAX_METHODS) break
  }

  return out
}

function sampleItemsForSynthesis(
  items: KeywordSearchItem[],
  query: string,
  intent: KeywordSearchIntent,
  focusPreset?: KeywordSearchFocusPreset
): KeywordSearchItem[] {
  const nonAds = items.filter((i) => !i.isAdOrReseller)
  const pool = nonAds.length >= 6 ? nonAds : items
  const wantsApiOrCode = /\bapi\b|github|开源|代码|repo|cli/i.test(query)
  const useLearnCaps =
    focusPreset === 'learn' || ((!focusPreset || focusPreset === 'auto') && intent === 'learn')
  const useDealsCaps =
    !useLearnCaps &&
    (focusPreset === 'deals' ||
      ((!focusPreset || focusPreset === 'auto') && intent === 'deals')) &&
    !wantsApiOrCode
  const caps: Record<string, number> = useLearnCaps
    ? { github: 6, hn: 5, reddit: 4, web: 5, bilibili: 4, zh_guides: 5, x: 4, domestic_news: 1 }
    : useDealsCaps
      ? { x: 20, bilibili: 4, domestic_news: 6, zh_guides: 5, github: 0, hn: 2 }
      : { x: 14, bilibili: 4, domestic_news: 8, zh_guides: 5, github: 3, hn: 3 }

  const buckets = new Map<string, KeywordSearchItem[]>()
  for (const item of pool) {
    const cap = caps[item.channel] ?? 3
    if (cap <= 0) continue
    const list = buckets.get(item.channel) ?? []
    if (list.length < cap) {
      list.push(item)
      buckets.set(item.channel, list)
    }
  }

  const sampled: KeywordSearchItem[] = []
  let round = 0
  while (sampled.length < MAX_SAMPLE) {
    let added = false
    for (const list of buckets.values()) {
      const item = list[round]
      if (item) {
        sampled.push(item)
        added = true
        if (sampled.length >= MAX_SAMPLE) break
      }
    }
    if (!added) break
    round += 1
  }
  return sampled
}

function formatItemForPrompt(item: KeywordSearchItem, idx: number): string {
  const flag = item.isAdOrReseller ? 'AD_SUSPECT' : 'OK'
  const date = item.publishedAt ? item.publishedAt.slice(0, 10) : '-'
  const signals: string[] = []
  if (item.reputation?.tier === 'caution') signals.push('REPUTATION_CAUTION')
  else if (item.reputation?.tier === 'trusted') signals.push('REPUTATION_TRUSTED')
  if (item.qualityHints && item.qualityHints.length > 0) {
    signals.push(item.qualityHints.slice(0, 3).join('/'))
  }
  const signalSuffix = signals.length > 0 ? ` | [${signals.join(', ')}]` : ''
  if (item.channel === 'x' && item.summary.trim()) {
    const fullBody = item.summary.replace(/"/g, "'").replace(/\s+/g, ' ').slice(0, 280)
    return `[${idx}] x | ${item.sourceName} | ${flag} | ${date}${signalSuffix} | ${fullBody}`
  }
  const safeTitle = item.title.replace(/"/g, "'").replace(/\s+/g, ' ').slice(0, 150)
  const safeSummary = item.summary.replace(/"/g, "'").replace(/\s+/g, ' ').slice(0, 130)
  const body = safeSummary && safeSummary !== safeTitle ? `${safeTitle} | ${safeSummary}` : safeTitle
  return `[${idx}] ${item.channel} | ${item.sourceName} | ${flag} | ${date}${signalSuffix} | ${body}`
}

async function translateEnglishBriefs(params: {
  items: KeywordSearchItem[]
  llm: Pick<LlmClient, 'hasApiKey' | 'complete'>
  signal?: AbortSignal
}): Promise<Map<string, string>> {
  const { items, llm, signal } = params
  const briefByUrl = new Map<string, string>()
  const pending = items
    .filter((it) => !it.isAdOrReseller && !it.zhBrief && !/[\u4e00-\u9fff]/.test(it.title))
    .slice(0, 24)

  if (pending.length === 0) return briefByUrl

  const lines = pending
    .map((it, i) => `[${i}] ${it.title.replace(/"/g, "'").replace(/\s+/g, ' ').slice(0, 160)}`)
    .join('\n')

  try {
    const timeout = AbortSignal.timeout(BRIEF_FILL_TIMEOUT_MS)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
    const raw = await llm.complete(
      [
        { role: 'system', content: BRIEF_PROMPT },
        { role: 'user', content: lines }
      ],
      combined
    )
    const parsed = extractJson(raw) as { briefs?: Array<{ i?: unknown; brief?: unknown }> } | null
    for (const b of parsed?.briefs ?? []) {
      const idx = typeof b.i === 'number' ? b.i : Number(b.i)
      const text = typeof b.brief === 'string' ? b.brief.trim() : ''
      if (Number.isInteger(idx) && idx >= 0 && idx < pending.length && text) {
        const target = pending[idx]
        if (target) briefByUrl.set(target.url, text.slice(0, 120))
      }
    }
  } catch {
    // 摘要翻译超时或失败时保留原文标题，不阻断主清单
  }
  return briefByUrl
}

function fallbackSummary(query: string, items: KeywordSearchItem[]): string {
  if (items.length === 0) return `暂未检索到与「${query}」直接相关的内容。`
  const organic = items.filter((i) => !i.isAdOrReseller).length
  return `围绕「${query}」共检索到 ${items.length} 条结果（有效内容 ${organic} 条），可按上方通道筛选查看。`
}

export async function synthesizeKeywordSearch(params: {
  query: string
  intent: KeywordSearchIntent
  focusPreset?: KeywordSearchFocusPreset
  customPrompt?: string
  keywords?: string[]
  items: KeywordSearchItem[]
  llm?: Pick<LlmClient, 'hasApiKey' | 'complete'>
  useLlm?: boolean
  signal?: AbortSignal
}): Promise<SynthesisOutput> {
  const {
    query,
    intent,
    focusPreset,
    customPrompt,
    keywords = [],
    items,
    llm,
    useLlm = true,
    signal
  } = params
  const fallback = fallbackSummary(query, items)
  if (!useLlm || !llm?.hasApiKey() || items.length === 0) {
    return { summary: fallback, methods: [], resellerUrls: new Set(), briefByUrl: new Map() }
  }

  const sampled = sampleItemsForSynthesis(items, query, intent, focusPreset)
  const lines = sampled.map(formatItemForPrompt).join('\n')
  const systemPrompt = buildSynthesisSystemPrompt(intent, focusPreset, customPrompt)
  const kwLine = keywords.length > 0 ? `\nRequired keywords: ${keywords.join(', ')}` : ''

  const runMain = async (): Promise<{
    summary: string
    methods: KeywordSearchMethod[]
    resellerUrls: Set<string>
  }> => {
    try {
      const timeout = AbortSignal.timeout(SYNTHESIS_TIMEOUT_MS)
      const combinedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
      const raw = await llm.complete(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Query: ${query}${kwLine}\nItems:\n${lines}` }
        ],
        combinedSignal
      )
      const parsed = extractJson(raw)
      if (!parsed || typeof parsed !== 'object') {
        return { summary: fallback, methods: [], resellerUrls: new Set() }
      }
      const rec = parsed as Record<string, unknown>
      const summary =
        typeof rec.summary === 'string' && rec.summary.trim()
          ? rec.summary.trim().slice(0, 240)
          : fallback
      const methods = groundMethods(rec.methods, sampled)
      const resellerUrls = new Set<string>()
      if (Array.isArray(rec.resellerIndexes)) {
        for (const rawIdx of rec.resellerIndexes) {
          const idx = typeof rawIdx === 'number' ? rawIdx : Number(rawIdx)
          if (Number.isInteger(idx) && idx >= 0 && idx < sampled.length) {
            const item = sampled[idx]
            if (item) resellerUrls.add(item.url)
          }
        }
      }
      return { summary, methods, resellerUrls }
    } catch {
      return { summary: fallback, methods: [], resellerUrls: new Set() }
    }
  }

  const [main, briefByUrl] = await Promise.all([
    runMain(),
    translateEnglishBriefs({ items, llm, ...(signal ? { signal } : {}) })
  ])

  return {
    summary: main.summary,
    methods: main.methods,
    resellerUrls: main.resellerUrls,
    briefByUrl
  }
}
