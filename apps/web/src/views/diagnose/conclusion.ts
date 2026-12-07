import type { DiagnosisCard, DiagnosisPoint } from '../../api/resources'

export type DiagnosisConclusion = {
  verdict: string
  confirmed: string[]
  unconfirmed: string[]
  next: Array<{ label: string; url: string }>
  fullText: string
}

export const CONCLUSION_NOTE = '以上只整理公开来源与说法，不做真假判断；请打开原文自行确认。'

const DOMAIN_LABEL_ZH: Record<string, string> = {
  Reuters: '路透社',
  AP: '美联社',
  'AP News': '美联社',
  BBC: 'BBC 新闻',
  'The Guardian': '卫报'
}

function localizeDomainLabel(raw: string): string {
  const trimmed = raw.trim()
  return DOMAIN_LABEL_ZH[trimmed] ?? trimmed
}

function uniqueNames(points: DiagnosisPoint[]): string[] {
  return [...new Set(points.map((point) => point.sourceName).filter(Boolean))]
}

function summarizeMaterials(points: DiagnosisPoint[]): string | null {
  if (points.length === 0) return null

  const supports = points.filter((point) => point.relation === 'supports').length
  const refutes = points.filter((point) => point.relation === 'refutes').length
  const contexts = points.filter((point) => point.relation === 'context').length
  const parts = [
    supports > 0 ? `${supports} 条支持` : '',
    contexts > 0 ? `${contexts} 条补充背景` : '',
    refutes > 0 ? `${refutes} 条提出反驳` : ''
  ].filter(Boolean)

  return `共整理 ${points.length} 条公开材料${parts.length > 0 ? `：${parts.join('、')}` : ''}。`
}


export function buildDiagnosisConclusion(card: DiagnosisCard): DiagnosisConclusion {
  const points = card.points ?? []
  const contradictions = card.contradictions ?? []
  const notFound = card.notFound ?? []
  const uncovered = card.uncoveredDomains ?? []

  const primary = uniqueNames(points.filter((point) => point.sourceIdentity === 'primary'))
  const official = uniqueNames(points.filter((point) => point.sourceIdentity === 'official_response'))
  const wires = uniqueNames(points.filter((point) => point.sourceIdentity === 'wire'))
  const authoritative = [...new Set([...primary, ...official])]

  const supports = points.filter((point) => point.relation === 'supports').length
  const refutes = points.filter((point) => point.relation === 'refutes').length

  const blockerMessages = [
    ...new Set(
      (card.reviews ?? [])
        .flatMap((review) => review.findings)
        .filter((finding) => finding.severity === 'blocker')
        .map((finding) => finding.message)
    )
  ]

  let verdict: string
  if (points.length === 0) {
    verdict = '这次没有找到可用的公开材料，暂时无法形成结论。'
  } else if (contradictions.length > 0 || (supports > 0 && refutes > 0)) {
    verdict = '公开来源里存在并列甚至相反的说法，本报告只并列呈现，不做裁决。'
  } else if (authoritative.length > 0 && supports > 0) {
    verdict = `已找到${authoritative.slice(0, 2).join('、')}等官方或一手材料，可以对照原文核对；其余来源多用于补充背景。`
  } else if (authoritative.length > 0) {
    verdict = '找到了官方或一手材料，但它没有直接支撑这条说法，需要按原文核对具体表述。'
  } else if (supports > 0) {
    verdict = '目前材料以媒体或二手来源为主，尚未找到官方原文，结论需要人工确认。'
  } else {
    verdict = `找到 ${points.length} 条材料，但都属于背景信息，没有来源直接支持或反驳这条说法，结论需要人工确认。`
  }

  const confirmed: string[] = []
  const materials = summarizeMaterials(points)
  if (materials) confirmed.push(materials)
  if (primary.length > 0) confirmed.push(`可核对的一手来源：${primary.slice(0, 3).join('、')}。`)
  if (official.length > 0) confirmed.push(`官方回应或发布：${official.slice(0, 3).join('、')}。`)
  if (wires.length > 0) confirmed.push(`国际通讯社报道：${wires.slice(0, 3).join('、')}。`)
  if (contradictions.length > 0) {
    confirmed.push(`存在 ${contradictions.length} 组并列说法，已在正文分栏展示。`)
  }

  const unconfirmed: string[] = []
  for (const item of notFound) unconfirmed.push(item)
  if (uncovered.length > 0) {
    const names = uncovered.map((item) => localizeDomainLabel(item.split('：')[0] || item))
    unconfirmed.push(`${uncovered.length} 类来源未覆盖：${names.join('、')}。`)
  }
  if (authoritative.length === 0) {
    unconfirmed.push('没有找到官方原文或一手文件。')
  }
  if (blockerMessages.length > 0) {
    unconfirmed.push(`专家复核提出 ${blockerMessages.length} 条严重提示，详见下方「专家复核」。`)
  }

  const next = (card.nextSteps ?? []).map((link) => ({ label: link.label, url: link.url }))

  const fullText = [
    ...(card.analysisSummary ? ['【核心结论】', card.analysisSummary, ''] : []),
    ...(card.keyFacts && card.keyFacts.length > 0
      ? ['【关键事实】', ...card.keyFacts.map((fact) => `- ${fact}`), '']
      : []),
    '【核查判断】',
    verdict,
    '',
    '【目前能确认】',
    ...(confirmed.length > 0 ? confirmed.map((item) => `- ${item}`) : ['- 暂无可确认的公开材料。']),
    '',
    '【还不能确认】',
    ...(unconfirmed.length > 0 ? unconfirmed.map((item) => `- ${item}`) : ['- 暂未发现明确缺口。']),
    '',
    '【建议下一步】',
    ...(next.length > 0
      ? next.map((item) => `- ${item.label} ${item.url}`)
      : ['- 打开已列出的来源，逐条核对原文。']),
    '',
    CONCLUSION_NOTE
  ].join('\n')

  return { verdict, confirmed, unconfirmed, next, fullText }
}