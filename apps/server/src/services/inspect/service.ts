import { randomUUID } from 'node:crypto'
import type {
  CreateInspectRequest,
  InspectCommunityNote,
  InspectSentiment,
  InspectStep,
  InspectVerdict,
  ItemInspectionView
} from '@goodnews/contracts'
import { collectorError } from '../../collectors/base.js'
import {
  isSafePublicHttpUrl,
  readWebpageContent,
  type WebpageContent
} from '../../agent/local-web-tools.js'
import type { Db } from '../../infra/db/connection.js'
import { extractJson } from '../diagnosis/parser.js'
import { llmWebSearchProvider } from '../diagnosis/search-providers/llm-web-search.js'
import { normalizeGlobalUrl, sha256Hex } from '../hot/triage/layer1-clean.js'
import { cleanText } from '../ingest/clean.js'
import { IntelMemoryStore } from '../intel/memory-store.js'
import { readSourceUrl } from '../intel/source-reader.js'
import type { LlmClient } from '../llm/client.js'
import type { ModelConfigService } from '../model-config/service.js'
import { runHnChannel } from '../search/channels.js'
import { fetchCommunityGuideHints, runRedditChannel } from '../search/web-channels.js'
import {
  buildHeuristicInspection,
  extractGithubRepoFromUrl,
  extractInThreadNotes,
  extractInspectQuery,
  inferSentiment,
  isInspectNoteRelevant,
  sourceReadToWebpageContent
} from './helpers.js'

export {
  extractGithubRepoFromUrl,
  extractInspectQuery,
  inferSentiment,
  isInspectNoteRelevant
} from './helpers.js'

const VALID_VERDICTS = new Set<InspectVerdict>([
  'real_perk',
  'useful_tool',
  'hype_pr',
  'reseller_ad',
  'expired',
  'unverified'
])
const VALID_SENTIMENTS = new Set<InspectSentiment>(['positive', 'mixed', 'warning'])

const INSPECT_SYNTHESIS_PROMPT = `You are a pragmatic tech & deal evaluator. Given an item's metadata, optional webpage text, and community feedback (Reddit / Linux.do / V2EX / Hacker News), produce a sharp, actionable Chinese assessment.

Output STRICT JSON only (no markdown fences):
{"verdict":"real_perk|useful_tool|hype_pr|reseller_ad|expired|unverified","verdictReason":"...","summary":"...","quotaAndPrice":"...","steps":["..."],"pitfalls":["..."],"communitySentiments":["positive|mixed|warning"]}

Rules:
- Write ALL text fields in direct, practical Chinese. Avoid vague fence-sitting phrases or "verify it yourself" disclaimers.
- Classification guide:
  - real_perk: verifiable free quota, student deal, grant or promo with real value.
  - useful_tool: genuine open-source tool, library, workflow, API or productivity product.
  - hype_pr: clickbait hype, shallow benchmark brag or vague announcement lacking usable details.
  - reseller_ad: proxy top-up, shared account seller, referral spam, gray-market carding or ad lead.
  - expired: promotion ended, repo archived/abandoned, or service shut down.
  - unverified: insufficient concrete facts to confirm any of the above.
- Ground numbers, quotas, pricing, setup steps and risks strictly in the provided webpage text, summary and community notes. Never fabricate specifics.
- If pricing/quota is absent from provided context, set quotaAndPrice to "原文未披露具体额度/价格".
- verdictReason: <= 45 Chinese chars explaining why this verdict was chosen.
- summary: <= 90 Chinese chars summarizing core value and real-world takeaway.
- steps: 2-4 concise actionable steps (how to claim/install/verify, or safer official alternative when reseller_ad/expired).
- pitfalls: 1-4 concrete caveats/limits (card binding, IP/region check, ban risk, quota cut, auto-renewal, hidden paywall).
- communitySentiments: array matching the exact length of provided Community Notes, each "positive", "mixed", or "warning".`

export type InspectHelpers = {
  readPage?: (url: string, signal?: AbortSignal) => Promise<WebpageContent>
  searchReddit?: typeof runRedditChannel
  searchZhCommunity?: typeof fetchCommunityGuideHints
  searchHn?: typeof runHnChannel
}

type InspectRow = {
  id: string
  url: string
  url_hash: string
  title: string
  source_name: string
  verdict: string
  verdict_reason: string
  summary: string
  quota_and_price: string
  steps_json: string
  pitfalls_json: string
  community_json: string
  webpage_read: number
  created_at: string
  updated_at: string
}

export type InspectOptions = {
  onProgress?: (step: InspectStep, message: string) => void
  signal?: AbortSignal
}

function withTimeout(ms: number, parent?: AbortSignal): AbortSignal {
  const timer = AbortSignal.timeout(ms)
  return parent ? AbortSignal.any([parent, timer]) : timer
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw Object.assign(new Error('已取消鉴定'), { name: 'AbortError' })
  }
}

function parseJsonArray<T>(raw: string): T[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function normalizeVerdict(raw: unknown): InspectVerdict {
  return typeof raw === 'string' && VALID_VERDICTS.has(raw as InspectVerdict)
    ? (raw as InspectVerdict)
    : 'unverified'
}

function rowToView(row: InspectRow, cached = false): ItemInspectionView {
  return {
    id: row.id,
    url: row.url,
    title: row.title,
    sourceName: row.source_name,
    verdict: normalizeVerdict(row.verdict),
    verdictReason: row.verdict_reason,
    summary: row.summary,
    quotaAndPrice: row.quota_and_price,
    steps: parseJsonArray<string>(row.steps_json),
    pitfalls: parseJsonArray<string>(row.pitfalls_json),
    communityNotes: parseJsonArray<InspectCommunityNote>(row.community_json),
    webpageRead: row.webpage_read === 1,
    ...(cached ? { cached: true } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export class InspectService {
  private readonly hasCustomReadPage: boolean
  private readonly readPage: (url: string, signal?: AbortSignal) => Promise<WebpageContent>
  private readonly searchReddit: typeof runRedditChannel
  private readonly searchZhCommunity: typeof fetchCommunityGuideHints
  private readonly searchHn: typeof runHnChannel

  constructor(
    private readonly db: Db,
    private readonly llm?: LlmClient,
    private readonly modelConfig?: ModelConfigService,
    helpers: InspectHelpers = {}
  ) {
    this.hasCustomReadPage = Boolean(helpers.readPage)
    this.readPage = helpers.readPage ?? readWebpageContent
    this.searchReddit = helpers.searchReddit ?? runRedditChannel
    this.searchZhCommunity = helpers.searchZhCommunity ?? fetchCommunityGuideHints
    this.searchHn = helpers.searchHn ?? runHnChannel
  }

  getByUrl(rawUrl: string): ItemInspectionView | null {
    const normalized = normalizeGlobalUrl(rawUrl.trim())
    if (!normalized) return null
    const row = this.db
      .prepare('SELECT * FROM item_inspections WHERE url_hash = ?')
      .get(sha256Hex(normalized)) as InspectRow | undefined
    return row ? rowToView(row, false) : null
  }

  list(limit = 50): ItemInspectionView[] {
    const safeLimit = Math.min(Math.max(1, limit), 200)
    const rows = this.db
      .prepare('SELECT * FROM item_inspections ORDER BY updated_at DESC LIMIT ?')
      .all(safeLimit) as InspectRow[]
    return rows.map((row) => rowToView(row, false))
  }

  remove(id: string): boolean {
    return this.db.prepare('DELETE FROM item_inspections WHERE id = ?').run(id).changes > 0
  }

  async inspect(
    input: CreateInspectRequest,
    options: InspectOptions = {}
  ): Promise<ItemInspectionView> {
    const normalizedUrl = normalizeGlobalUrl(input.url.trim())
    if (!isSafePublicHttpUrl(normalizedUrl)) {
      throw collectorError('INVALID_ARGUMENT', '仅支持鉴定公开 HTTP/HTTPS 网页链接')
    }
    throwIfAborted(options.signal)

    if (!input.forceRefresh) {
      const cached = this.getByUrl(normalizedUrl)
      if (cached) return { ...cached, cached: true }
    }

    // Step 1: 结构化直读目标原文（自动识别 GitHub / Reddit / X / V2EX / HN / Telegram / 网页）
    options.onProgress?.('page', '① 正在直读原文提取额度、参数与站内反馈…')
    let page: WebpageContent | null = null
    let inThreadNotes: InspectCommunityNote[] = []
    try {
      if (this.hasCustomReadPage) {
        page = await this.readPage(normalizedUrl, withTimeout(8_000, options.signal))
      } else {
        const sourceRead = await readSourceUrl(normalizedUrl, {
          signal: withTimeout(9_000, options.signal)
        })
        if (sourceRead.ok) {
          page = sourceReadToWebpageContent(sourceRead)
          inThreadNotes = extractInThreadNotes(sourceRead)
          try {
            new IntelMemoryStore(this.db).upsertFromReadResult(sourceRead)
          } catch {
            // 归档异常不阻断鉴定流程
          }
        }
      }
    } catch (error) {
      if (options.signal?.aborted) throw error
      page = null
    }
    throwIfAborted(options.signal)

    // Step 2: 并行排查社区口碑与避坑（Reddit / Linux.do / V2EX / 少数派 / HN）
    options.onProgress?.('community', '② 正在排查 Reddit / Linux.do / V2EX / HN 真实口碑与避坑…')
    const coreQuery = extractInspectQuery(input.title, page?.title, normalizedUrl)
    const externalNotes = await this.gatherCommunitySignals(
      coreQuery,
      normalizedUrl,
      options.signal
    )
    const mergedNotes: InspectCommunityNote[] = []
    const seenNoteUrls = new Set<string>()
    for (const note of [...inThreadNotes, ...externalNotes]) {
      if (seenNoteUrls.has(note.url)) continue
      seenNoteUrls.add(note.url)
      mergedNotes.push(note)
      if (mergedNotes.length >= 6) break
    }
    const communityNotes = mergedNotes
    throwIfAborted(options.signal)

    // Step 3: 结构化定性与实操干货提炼
    options.onProgress?.('synthesize', '③ 正在提炼定性结论、实操干货与避坑清单…')
    const synthesized = await this.synthesize(input, page, communityNotes, options.signal)
    throwIfAborted(options.signal)

    return this.upsertRow({
      url: normalizedUrl,
      title: cleanText(input.title).slice(0, 300) || page?.title || normalizedUrl,
      sourceName: cleanText(input.sourceName ?? '').slice(0, 80),
      webpageRead: Boolean(page?.content),
      verdict: synthesized.verdict,
      verdictReason: synthesized.verdictReason,
      summary: synthesized.summary,
      quotaAndPrice: synthesized.quotaAndPrice,
      steps: synthesized.steps,
      pitfalls: synthesized.pitfalls,
      communityNotes: synthesized.communityNotes
    })
  }

  private async gatherCommunitySignals(
    coreQuery: string,
    targetUrl: string,
    parentSignal?: AbortSignal
  ): Promise<InspectCommunityNote[]> {
    if (!coreQuery) return []

    const githubRepo = extractGithubRepoFromUrl(targetUrl)
    const notes: InspectCommunityNote[] = []
    const seenUrls = new Set<string>([targetUrl])

    const addNote = (source: string, title: string, snippet: string, rawUrl: string) => {
      if (notes.length >= 6) return
      const url = normalizeGlobalUrl(rawUrl)
      if (!isSafePublicHttpUrl(url) || seenUrls.has(url)) return
      const cleanTitle = cleanText(title).slice(0, 140)
      if (!cleanTitle) return
      const cleanSnippet = cleanText(snippet).slice(0, 220)
      if (!isInspectNoteRelevant(`${cleanTitle} ${cleanSnippet} ${url}`, coreQuery, githubRepo)) {
        return
      }
      seenUrls.add(url)
      notes.push({
        source,
        title: cleanTitle,
        snippet: cleanSnippet,
        url,
        sentiment: inferSentiment(`${cleanTitle} ${cleanSnippet}`)
      })
    }

    const resolvedModelCfg = this.modelConfig?.resolve() ?? null
    const zhQuery = githubRepo
      ? `"${githubRepo.repo}" 实测 避坑`
      : `${coreQuery} 避坑 OR 额度 OR 封号 OR 实测`

    const [redditRes, zhRes, hnRes] = await Promise.allSettled([
      this.searchReddit(coreQuery, '90d', withTimeout(8_000, parentSignal), resolvedModelCfg),
      this.searchZhCommunity(zhQuery, withTimeout(8_000, parentSignal)),
      this.searchHn(coreQuery, '90d', withTimeout(8_000, parentSignal))
    ])

    const collectZh = () => {
      if (zhRes.status === 'fulfilled') {
        for (const hit of zhRes.value) {
          addNote(hit.sourceName || '中文社区', hit.title, hit.snippet, hit.url)
        }
      }
    }
    const collectReddit = () => {
      if (redditRes.status === 'fulfilled') {
        for (const item of redditRes.value.items) {
          addNote(item.sourceName || 'Reddit', item.title, item.summary, item.url)
        }
      }
    }
    const collectHn = () => {
      if (hnRes.status === 'fulfilled') {
        for (const item of hnRes.value.items) {
          addNote('Hacker News', item.title, item.summary, item.url)
        }
      }
    }

    if (githubRepo) {
      collectReddit()
      collectHn()
      collectZh()
    } else {
      collectZh()
      collectReddit()
      collectHn()
    }

    if (notes.length < 2 && resolvedModelCfg && !parentSignal?.aborted) {
      if (llmWebSearchProvider.isAvailable(resolvedModelCfg)) {
        try {
          const fallbackQuery = githubRepo
            ? `"${githubRepo.repo}" OR "${githubRepo.owner}/${githubRepo.repo}" review reddit hackernews`
            : `${coreQuery} review limit pitfall reddit OR linux.do`
          const webHits = await llmWebSearchProvider.search(fallbackQuery, {
            limit: 5,
            signal: withTimeout(10_000, parentSignal),
            config: resolvedModelCfg
          })
          for (const hit of webHits) {
            addNote(hit.sourceName || 'AI 联网', hit.title, hit.snippet, hit.url)
          }
        } catch {
          // 社区补搜失败不影响已有结果
        }
      }
    }

    return notes
  }

  private async synthesize(
    input: CreateInspectRequest,
    page: WebpageContent | null,
    notes: InspectCommunityNote[],
    parentSignal?: AbortSignal
  ): Promise<{
    verdict: InspectVerdict
    verdictReason: string
    summary: string
    quotaAndPrice: string
    steps: string[]
    pitfalls: string[]
    communityNotes: InspectCommunityNote[]
  }> {
    const fallback = buildHeuristicInspection(input, page, notes)
    if (!this.llm || !this.llm.hasApiKey()) {
      return { ...fallback, communityNotes: notes }
    }

    const communityListing =
      notes.length > 0
        ? notes
            .map(
              (n, idx) =>
                `[${idx + 1}] (${n.source}) ${n.title}${n.snippet ? ` — ${n.snippet}` : ''}`
            )
            .join('\n')
        : '(none)'

    const userPrompt = [
      `Title: ${input.title.slice(0, 300)}`,
      `Source: ${input.sourceName || 'unknown'}`,
      `URL: ${input.url}`,
      `Input Summary: ${(input.summary ?? '').slice(0, 800) || '(none)'}`,
      `Page Content (${page?.content ? 'fetched' : 'unavailable'}):\n${(page?.content ?? '').slice(0, 2600) || '(unavailable)'}`,
      `Community Notes:\n${communityListing}`
    ].join('\n\n')

    try {
      const raw = await this.llm.complete(
        [
          { role: 'system', content: INSPECT_SYNTHESIS_PROMPT },
          { role: 'user', content: userPrompt }
        ],
        withTimeout(18_000, parentSignal)
      )
      const parsed = extractJson(raw) as Record<string, unknown> | null
      if (!parsed || typeof parsed !== 'object') {
        return { ...fallback, communityNotes: notes }
      }

      const verdict = VALID_VERDICTS.has(parsed.verdict as InspectVerdict)
        ? (parsed.verdict as InspectVerdict)
        : fallback.verdict
      const verdictReason =
        typeof parsed.verdictReason === 'string' && parsed.verdictReason.trim()
          ? parsed.verdictReason.trim().slice(0, 120)
          : fallback.verdictReason
      const summary =
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim().slice(0, 200)
          : fallback.summary
      const quotaAndPrice =
        typeof parsed.quotaAndPrice === 'string' && parsed.quotaAndPrice.trim()
          ? parsed.quotaAndPrice.trim().slice(0, 140)
          : fallback.quotaAndPrice

      const steps = Array.isArray(parsed.steps)
        ? parsed.steps
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().slice(0, 160))
            .slice(0, 4)
        : []
      const pitfalls = Array.isArray(parsed.pitfalls)
        ? parsed.pitfalls
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().slice(0, 160))
            .slice(0, 4)
        : []

      const rawSentiments = Array.isArray(parsed.communitySentiments)
        ? parsed.communitySentiments
        : []
      const updatedNotes = notes.map((note, idx) => {
        const cand = rawSentiments[idx]
        const sentiment =
          typeof cand === 'string' && VALID_SENTIMENTS.has(cand as InspectSentiment)
            ? (cand as InspectSentiment)
            : note.sentiment
        return { ...note, sentiment }
      })

      return {
        verdict,
        verdictReason,
        summary,
        quotaAndPrice,
        steps: steps.length > 0 ? steps : fallback.steps,
        pitfalls: pitfalls.length > 0 ? pitfalls : fallback.pitfalls,
        communityNotes: updatedNotes
      }
    } catch {
      return { ...fallback, communityNotes: notes }
    }
  }

  private upsertRow(data: {
    url: string
    title: string
    sourceName: string
    webpageRead: boolean
    verdict: InspectVerdict
    verdictReason: string
    summary: string
    quotaAndPrice: string
    steps: string[]
    pitfalls: string[]
    communityNotes: InspectCommunityNote[]
  }): ItemInspectionView {
    const urlHash = sha256Hex(data.url)
    const existing = this.db
      .prepare('SELECT id, created_at FROM item_inspections WHERE url_hash = ?')
      .get(urlHash) as { id: string; created_at: string } | undefined

    const id = existing?.id ?? randomUUID()
    const now = new Date().toISOString()
    const createdAt = existing?.created_at ?? now

    this.db
      .prepare(
        `INSERT INTO item_inspections (
           id, url, url_hash, title, source_name, verdict, verdict_reason, summary,
           quota_and_price, steps_json, pitfalls_json, community_json, webpage_read,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(url_hash) DO UPDATE SET
           url = excluded.url,
           title = excluded.title,
           source_name = excluded.source_name,
           verdict = excluded.verdict,
           verdict_reason = excluded.verdict_reason,
           summary = excluded.summary,
           quota_and_price = excluded.quota_and_price,
           steps_json = excluded.steps_json,
           pitfalls_json = excluded.pitfalls_json,
           community_json = excluded.community_json,
           webpage_read = excluded.webpage_read,
           updated_at = excluded.updated_at`
      )
      .run(
        id,
        data.url,
        urlHash,
        data.title,
        data.sourceName,
        data.verdict,
        data.verdictReason,
        data.summary,
        data.quotaAndPrice,
        JSON.stringify(data.steps),
        JSON.stringify(data.pitfalls),
        JSON.stringify(data.communityNotes),
        data.webpageRead ? 1 : 0,
        createdAt,
        now
      )

    const saved = this.db
      .prepare('SELECT * FROM item_inspections WHERE id = ?')
      .get(id) as InspectRow
    return rowToView(saved, false)
  }
}
