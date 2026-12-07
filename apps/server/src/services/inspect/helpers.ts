import type {
  CreateInspectRequest,
  InspectCommunityNote,
  InspectSentiment,
  InspectVerdict,
  ReadSourceResult
} from '@goodnews/contracts'
import { isSafePublicHttpUrl, type WebpageContent } from '../../agent/local-web-tools.js'
import { cleanText } from '../ingest/clean.js'
import { isResellerOrAd } from '../search/channels.js'

const WARNING_RE =
  /封号|被封|封禁|坑|骗|失效|过期|砍额度|代充|黑卡|翻车|跑路|限流|无法注册|需绑卡|风控|ban|scam|expired|nerf|waitlist|broken|paywall/i
const POSITIVE_RE =
  /好用|推荐|实测可用|真香|良心|亲测成功|白嫖成功|稳定可用|works great|solid|generous|free tier|open source/i
const EXPIRED_RE = /活动已结束|已过期|已下线|名额已满|链接失效|no longer available|has expired|discontinued/i
const TOOL_RE = /github\.com|开源|open[- ]?source|cli|mcp|sdk|plugin|工具|框架|自部署|workflow/i
const PERK_RE = /免费|白嫖|free\s*tier|free\s*plan|quota|credits|学生|coupon|grant|赠送|额度|\$\d+/i
const HYPE_RE = /震撼|颠覆|史上最强|炸裂|吊打|全民必备|彻底改变|game[- ]?changer|revolutionary/i
const PITFALL_HINT_RE =
  /绑卡|信用卡|credit card|封号|ban|风控|学生证|edu|地区|ip|代理|proxy|限流|rate limit|expired|仅限新用户|auto-?renew|扣费|waitlist/i

const INSPECT_NOISE_TOKENS = new Set([
  'github',
  'com',
  'www',
  'http',
  'https',
  'free',
  'open',
  'source',
  'tool',
  'tools',
  'project',
  'repo',
  'official',
  'guide',
  'review',
  'tier',
  'plan',
  'deal',
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this'
])

export function extractGithubRepoFromUrl(rawUrl: string): { owner: string; repo: string } | null {
  try {
    const u = new URL(rawUrl)
    if (!/^(?:www\.)?github\.com$/i.test(u.hostname)) return null
    const segs = u.pathname.split('/').filter(Boolean)
    if (segs.length < 2) return null
    const owner = segs[0]!.trim()
    const repo = segs[1]!.replace(/\.git$/i, '').trim()
    if (
      !owner ||
      !repo ||
      /^(topics|orgs|search|trending|explore|marketplace|sponsors)$/i.test(owner)
    ) {
      return null
    }
    return { owner, repo }
  } catch {
    return null
  }
}

export function extractInspectQuery(
  title: string,
  pageTitle?: string | null,
  targetUrl?: string | null
): string {
  const gh = targetUrl ? extractGithubRepoFromUrl(targetUrl) : null
  if (gh) {
    return gh.repo.length <= 4 ? `${gh.owner}/${gh.repo}` : gh.repo
  }
  const base = (title || pageTitle || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[[【（(][^\]】）)]{1,24}[\]】）)]/g, ' ')
    .trim()
    .replace(/^@[A-Za-z0-9_.-]+\s*[:：]\s*/, '')
    .replace(/(?:^|\s)(?:Show|Ask|Launch)\s+HN\s*[:：]\s*/i, ' ')
    .replace(/[^\p{L}\p{N}._+/\- ]+/gu, ' ')
  const tokens = cleanText(base)
    .split(/\s+/)
    .filter((t) => t.length >= 2)
  return tokens.slice(0, 6).join(' ')
}

export function isInspectNoteRelevant(
  text: string,
  coreQuery: string,
  githubRepo?: { owner: string; repo: string } | null
): boolean {
  const hay = text.toLowerCase()
  if (githubRepo) {
    const repoLow = githubRepo.repo.toLowerCase()
    const fullLow = `${githubRepo.owner}/${githubRepo.repo}`.toLowerCase()
    if (hay.includes(fullLow) || hay.includes(repoLow)) return true
    const spaced = repoLow.replace(/[-_]+/g, ' ').trim()
    if (spaced.length >= 6 && hay.includes(spaced)) return true
    const parts = repoLow.split(/[-_]+/).filter((p) => p.length >= 3)
    const distinctParts = parts.filter((p) => !INSPECT_NOISE_TOKENS.has(p))
    if (parts.length >= 2 && distinctParts.length >= 1) {
      const matchedAll = parts.filter((p) => hay.includes(p)).length
      const matchedDistinct = distinctParts.filter((p) => hay.includes(p)).length
      if (matchedDistinct >= 1 && matchedAll >= Math.min(parts.length, 2)) return true
    }
    return false
  }

  const rawTokens = coreQuery
    .toLowerCase()
    .split(/[\s/]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
  const anchors = rawTokens.filter((t) => !INSPECT_NOISE_TOKENS.has(t))
  const effective = anchors.length > 0 ? anchors : rawTokens
  if (effective.length === 0) return true
  const hits = effective.filter((tok) => hay.includes(tok)).length
  return hits >= 1
}

export function inferSentiment(text: string): InspectSentiment {
  if (WARNING_RE.test(text)) return 'warning'
  if (POSITIVE_RE.test(text)) return 'positive'
  return 'mixed'
}

function extractQuotaHint(text: string): string {
  const sentences = text
    .split(/[。\n!?；;]+/)
    .map((s) => cleanText(s))
    .filter((s) => s.length >= 6 && s.length <= 120)
  const hit = sentences.find((s) =>
    /(?:\$\d+|免费|额度|quota|credit|tokens?|rpm|tpm|free\s*tier|pro|订阅|月费|学生)/i.test(s)
  )
  return hit ? hit.slice(0, 90) : '原文未披露具体额度/价格'
}

export function buildHeuristicInspection(
  input: CreateInspectRequest,
  page: WebpageContent | null,
  notes: InspectCommunityNote[]
): {
  verdict: InspectVerdict
  verdictReason: string
  summary: string
  quotaAndPrice: string
  steps: string[]
  pitfalls: string[]
} {
  const combined = cleanText(
    `${input.title} ${input.summary ?? ''} ${page?.title ?? ''} ${page?.content ?? ''}`
  )
  const warningNotes = notes.filter((n) => n.sentiment === 'warning').length

  let verdict: InspectVerdict = 'unverified'
  let verdictReason = '已梳理原文与社区讨论，但缺少一手量化实测，建议结合社区反馈判断'
  if (isResellerOrAd(combined) || /代充|闲鱼|拼车|独享号|发卡/i.test(combined)) {
    verdict = 'reseller_ad'
    verdictReason = '检测到代过/发卡/引流营销特征，存在账号安全与资金风险'
  } else if (EXPIRED_RE.test(combined)) {
    verdict = 'expired'
    verdictReason = '页面或社区信息显示活动/功能已过期或下线'
  } else if (TOOL_RE.test(combined) || /github\.com/i.test(input.url)) {
    verdict = 'useful_tool'
    verdictReason = '具备明确项目仓库或工具文档，属于可落地的实用工具/方案'
  } else if (PERK_RE.test(combined)) {
    verdict = 'real_perk'
    verdictReason = '包含明确的免费额度或优惠线索，建议按官方条款核对资格'
  } else if (HYPE_RE.test(combined)) {
    verdict = 'hype_pr'
    verdictReason = '标题宣传较强但缺乏具体额度或可复现操作细节，疑似营销软文'
  }

  const summarySource = page?.content || input.summary || input.title
  const summary = cleanText(summarySource).slice(0, 90) || cleanText(input.title).slice(0, 90)
  const quotaAndPrice = extractQuotaHint(combined)

  const steps: string[] =
    verdict === 'reseller_ad'
      ? [
          '切勿通过私人代充、发卡网或共享账号渠道下单，谨防黑卡连坐封号。',
          '如需使用对应产品，请直接前往官网定价页核对官方自助开通方式。'
        ]
      : verdict === 'useful_tool'
        ? [
            '打开原文确认 README / 文档中的环境依赖、支持平台与许可证。',
            '先在测试环境或小范围试用，核对 API 密钥权限与计费配额限制。'
          ]
        : [
            '对照原文核对参与地区、账号资格与有效期等前置条件。',
            '优先参考下方社区真实讨论，确认近期是否仍能正常使用或领取。'
          ]

  const pitfalls: string[] = []
  if (PITFALL_HINT_RE.test(combined)) {
    pitfalls.push('原文提及绑卡/地区/账号风控或速率限制，动手前务必确认自身网络与账号环境。')
  }
  if (warningNotes > 0) {
    pitfalls.push(
      `社区检索发现 ${warningNotes} 条踩坑/风险提示（如封号、失效或限制），请重点查看下方记录。`
    )
  }
  if (!page?.content) {
    pitfalls.push('目标页面未能直接抓到完整正文（可能需登录或前端渲染），建议点击标题核对原文。')
  }
  if (pitfalls.length === 0) {
    pitfalls.push('暂未搜到大规模封号或失效预警，仍需留意官方后续条款变更与自动续费。')
  }

  return { verdict, verdictReason, summary, quotaAndPrice, steps, pitfalls }
}

export function sourceReadToWebpageContent(res: ReadSourceResult): WebpageContent | null {
  if (!res.ok) return null
  const metaParts: string[] = []
  if (typeof res.metrics.stars === 'number') metaParts.push(`Stars: ${res.metrics.stars}`)
  if (typeof res.metrics.openIssues === 'number')
    metaParts.push(`Open Issues: ${res.metrics.openIssues}`)
  if (typeof res.metrics.points === 'number') metaParts.push(`Points: ${res.metrics.points}`)
  if (typeof res.metrics.likes === 'number') metaParts.push(`Likes: ${res.metrics.likes}`)
  if (typeof res.metrics.comments === 'number') metaParts.push(`Comments: ${res.metrics.comments}`)

  const commentPreview = res.comments
    .slice(0, 6)
    .map((c) => `- ${c.author ? `${c.author}: ` : ''}${c.text}`)
    .join('\n')

  const combinedContent = [
    metaParts.length > 0 ? `[统计] ${metaParts.join(' | ')}` : '',
    res.content ?? '',
    commentPreview ? `[站内高热回复/Issue]\n${commentPreview}` : ''
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 4_200)

  if (!combinedContent && !res.title) return null
  return {
    url: res.url,
    title: res.title,
    publishedAt: res.publishedAt,
    content: combinedContent,
    links: res.links
  }
}

export function extractInThreadNotes(res: ReadSourceResult | null): InspectCommunityNote[] {
  if (!res || !res.ok || res.comments.length === 0) return []
  const out: InspectCommunityNote[] = []
  for (const c of res.comments) {
    if (out.length >= 3) break
    const text = cleanText(c.text)
    if (text.length < 12) continue
    const noteUrl =
      c.url && isSafePublicHttpUrl(c.url) ? c.url : `${res.url}#reply-${out.length + 1}`
    const headline = text.length > 72 ? `${text.slice(0, 72)}…` : text
    out.push({
      source: c.author ? `${res.source} · ${c.author}` : res.source,
      title: headline,
      snippet: text.slice(0, 220),
      url: noteUrl,
      sentiment: inferSentiment(text)
    })
  }
  return out
}
