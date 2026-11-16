import type { ContentInput, DimensionResult, ElementState } from '@goodnews/contracts'
import { ELEMENT_IDS } from '@goodnews/contracts'

const WEIGHTS = {
  source_transparency: 0.3,
  evidence_support: 0.35,
  timeliness: 0.15,
  completeness: 0.2
} as const

export type ScoreContext = {
  now: Date
}

function monthsBetween(from: Date, to: Date): number {
  let months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth())
  if (to.getDate() < from.getDate()) months -= 1
  return months
}

function build(
  key: 'source_transparency' | 'evidence_support' | 'timeliness' | 'completeness',
  elements: ElementState[]
): DimensionResult {
  const met = elements.filter((element) => element.met).length
  return {
    key,
    score: met * 25,
    status: 'scored',
    elements,
    evidenceIds: []
  }
}

export function scoreSource(content: ContentInput): DimensionResult {
  const hasAuthor = Boolean(content.author?.trim())
  const hasLink = content.sourceUrls.length > 0 || Boolean(content.url)
  const hasDate = Boolean(content.publishedAt)

  if (!hasAuthor && !hasLink && !hasDate) {
    return {
      key: 'source_transparency',
      score: null,
      status: 'unverifiable',
      elements: ELEMENT_IDS.source_transparency.map((id) => ({ id, met: false })),
      evidenceIds: []
    }
  }

  return build('source_transparency', [
    { id: 'publisher', met: hasAuthor },
    { id: 'original_link', met: hasLink },
    { id: 'published_at', met: hasDate },
    { id: 'citation', met: content.citations.length > 0 }
  ])
}

export function scoreEvidence(content: ContentInput): DimensionResult {
  const hasThirdParty = content.thirdPartySources.length >= 1
  if (!content.hasOriginalMaterial && !hasThirdParty) {
    return {
      key: 'evidence_support',
      score: null,
      status: 'unverifiable',
      elements: ELEMENT_IDS.evidence_support.map((id) => ({ id, met: false })),
      evidenceIds: []
    }
  }

  const domains = new Set<string>()
  for (const source of content.thirdPartySources) {
    const domain = source.domain ?? safeDomain(source.url)
    if (domain) domains.add(domain)
  }

  return build('evidence_support', [
    { id: 'original_material', met: content.hasOriginalMaterial },
    { id: 'third_party', met: hasThirdParty },
    { id: 'multi_domain', met: domains.size >= 2 },
    { id: 'no_contradiction', met: content.noContradiction }
  ])
}

export function scoreTimeliness(content: ContentInput, ctx: ScoreContext): DimensionResult {
  if (!content.publishedAt) {
    return {
      key: 'timeliness',
      score: null,
      status: 'unverifiable',
      elements: ELEMENT_IDS.timeliness.map((id) => ({ id, met: false })),
      evidenceIds: []
    }
  }

  const published = new Date(content.publishedAt)
  const months = Number.isNaN(published.getTime())
    ? Number.POSITIVE_INFINITY
    : monthsBetween(published, ctx.now)

  return build('timeliness', [
    { id: 'has_date', met: true },
    { id: 'within_2y', met: months <= 24 },
    { id: 'within_12m', met: months <= 12 },
    { id: 'within_6m', met: months <= 6 }
  ])
}

export function scoreCompleteness(content: ContentInput): DimensionResult {
  return build('completeness', [
    { id: 'background', met: content.background },
    { id: 'multiple_sides', met: content.multipleSides || content.explicitlySingleSide },
    { id: 'opponent_response', met: content.opponentResponse },
    { id: 'boundary', met: content.boundary }
  ])
}

const OPINION_WORDS = ['我认为', '我觉得', '应该', '必须', '显然', '毫无疑问', '在我看来']
const EMOTION_WORDS = ['愤怒', '震惊', '可耻', '恶心', '气死', '垃圾', '骗子', '洗白', '无耻']
const INCITEMENT_WORDS = ['转发', '扩散', '必须严惩', '全网', '人肉']

function countMatches(text: string, words: string[]): number {
  return words.reduce((total, word) => (text.includes(word) ? total + 1 : total), 0)
}

export function scoreStance(content: ContentInput): DimensionResult {
  const text = content.text
  const exclamations = (text.match(/[!！]/g) ?? []).length
  const emotion = countMatches(text, EMOTION_WORDS)
  const incitement = countMatches(text, INCITEMENT_WORDS)
  const opinion = countMatches(text, OPINION_WORDS)

  let label: 'neutral' | 'opinion' | 'emotional' | 'incitement' = 'neutral'
  if (incitement > 0 && exclamations >= 2) label = 'incitement'
  else if (emotion > 0) label = 'emotional'
  else if (opinion > 0) label = 'opinion'

  return {
    key: 'stance_emotion',
    score: null,
    status: 'not_applicable',
    label,
    intensity: Math.min(100, emotion * 25 + incitement * 25 + exclamations * 10),
    elements: [],
    evidenceIds: []
  }
}

export function scorePropagation(content: ContentInput): DimensionResult {
  if (!content.isSocial) {
    return {
      key: 'propagation_quality',
      score: null,
      status: 'not_applicable',
      elements: [],
      evidenceIds: []
    }
  }

  const comments = content.comments
  if (comments.length === 0) {
    return {
      key: 'propagation_quality',
      score: null,
      status: 'not_applicable',
      label: 'normal',
      intensity: 0,
      elements: [],
      evidenceIds: []
    }
  }

  const counter = new Map<string, number>()
  for (const comment of comments) {
    const normalized = comment.text.trim()
    counter.set(normalized, (counter.get(normalized) ?? 0) + 1)
  }

  let repeated = 0
  for (const count of counter.values()) {
    if (count >= 2) repeated += count
  }
  const ratio = repeated / comments.length

  const authors = comments
    .map((comment) => comment.author?.trim() ?? '')
    .filter((author) => author.length > 0)
  let similarAuthors = 0
  for (let i = 0; i < authors.length; i += 1) {
    const a = authors[i] ?? ''
    for (let j = i + 1; j < authors.length; j += 1) {
      const b = authors[j] ?? ''
      if (a.length > 2 && b.length > 2 && (a.includes(b) || b.includes(a))) similarAuthors += 1
    }
  }
  const authorRatio = authors.length > 0 ? similarAuthors / authors.length : 0

  let label: 'normal' | 'suspicious' | 'abnormal' = 'normal'
  if (ratio >= 0.6 || authorRatio >= 0.3) label = 'abnormal'
  else if (ratio >= 0.3 || authorRatio >= 0.15) label = 'suspicious'

  return {
    key: 'propagation_quality',
    score: null,
    status: 'not_applicable',
    label,
    intensity: Math.min(100, Math.round(ratio * 100)),
    elements: [],
    evidenceIds: []
  }
}

export function safeDomain(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

export function weightsOf(key: string): number {
  return WEIGHTS[key as keyof typeof WEIGHTS] ?? 0
}
