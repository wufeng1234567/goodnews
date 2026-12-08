import type { Page } from 'playwright-core'
import { asArray, asRecord, asString } from './base.js'
import type { CollectedComment } from './types.js'

export const COMMENT_API_RE =
  /pc_club_productPageComments|productPageComments|getCommentListWithCard|getCommentListPage|getLegoWareDetailComment|getFoldCommentList|commentList/i
export const AUTH_URL_RE = /passport\.jd\.com|plogin\.m\.jd\.com|\/new\/login\.aspx/i
export const RISK_MARKER_RE =
  /risk_handler|pc-frequent-pro\.pf\.jd\.com|PC频控页|暂时无法展示该商品的信息|安全验证|访问过于频繁|cfe\.m\.jd\.com\/privatedomain|jcap|verify\.jd\.com/i

export type JdGateCheck = { kind: 'ok' | 'risk' | 'auth'; reason?: string }

/** 提取并归一化京东晒图 URL（支持字符串数组与 `{ largePicURL, picURL, imgUrl, picUrl, url }` 对象，去重并限制最多 12 张）。 */
export function extractJdImages(raw: unknown): string[] {
  const arr = asArray(raw)
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of arr) {
    let url = ''
    if (typeof entry === 'string') {
      url = entry.trim()
    } else {
      const rec = asRecord(entry)
      url = (
        asString(rec.largePicURL) ||
        asString(rec.picURL) ||
        asString(rec.imgUrl) ||
        asString(rec.picUrl) ||
        asString(rec.url)
      ).trim()
    }
    if (!url) continue
    if (url.startsWith('//')) url = `https:${url}`
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue
    seen.add(url)
    out.push(url)
    if (out.length >= 12) break
  }
  return out
}

/** 解析 2026 `POST /client.action` body 中的分页与请求标记（支持 URL 编码表单或纯 JSON）。 */
export function parseJdRequestBodyMeta(postData: string): {
  pageNum?: number
  isFirstRequest?: boolean
  isCurrentSku?: boolean
} {
  const trimmed = postData.trim()
  if (!trimmed) return {}
  let bodyRec: Record<string, unknown> = {}
  try {
    if (trimmed.startsWith('{')) {
      const parsed = asRecord(JSON.parse(trimmed))
      bodyRec =
        typeof parsed.body === 'string'
          ? asRecord(JSON.parse(parsed.body))
          : Object.keys(asRecord(parsed.body)).length > 0
            ? asRecord(parsed.body)
            : parsed
    } else {
      const bodyStr = new URLSearchParams(trimmed).get('body')
      if (bodyStr) bodyRec = asRecord(JSON.parse(bodyStr))
    }
  } catch {
    return {}
  }
  const rawPage = Number(bodyRec.pageNum)
  const pageNum = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : undefined
  const isFirstRequest = typeof bodyRec.isFirstRequest === 'boolean' ? bodyRec.isFirstRequest : undefined
  const isCurrentSku = typeof bodyRec.isCurrentSku === 'boolean' ? bodyRec.isCurrentSku : undefined
  return {
    ...(pageNum !== undefined ? { pageNum } : {}),
    ...(isFirstRequest !== undefined ? { isFirstRequest } : {}),
    ...(isCurrentSku !== undefined ? { isCurrentSku } : {})
  }
}

/** 读取京东 2026 评价弹窗 `result.pageInfo.data.maxPage` 总页数。 */
export function extractJdMaxPage(raw: unknown): number | null {
  const root = asRecord(raw)
  const result = Object.keys(asRecord(root.result)).length > 0 ? asRecord(root.result) : root
  const maxPage = Number(asRecord(asRecord(result.pageInfo).data).maxPage)
  return Number.isFinite(maxPage) && maxPage > 0 ? Math.floor(maxPage) : null
}

/** 解码京东 2026 评价弹窗 `defaultGoodCountText` 默认好评汇总文案（兼容 Base64 UTF-8 与纯文本）。 */
export function extractJdDefaultGoodNote(raw: unknown): string | null {
  const root = asRecord(raw)
  const result = Object.keys(asRecord(root.result)).length > 0 ? asRecord(root.result) : root
  const rawText = asString(asRecord(asRecord(result.pageInfo).data).defaultGoodCountText).trim()
  if (!rawText) return null
  const hasControlOrReplacement = (text: string) => {
    for (const ch of text) {
      const cp = ch.codePointAt(0) ?? 0
      if (cp === 0xfffd || (cp < 0x20 && cp !== 0x09 && cp !== 0x0a && cp !== 0x0d)) return true
    }
    return false
  }
  if (/[\u4e00-\u9fff]/.test(rawText) && !hasControlOrReplacement(rawText)) return rawText
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(rawText) || rawText.length < 4 || rawText.length % 4 !== 0) return null
  try {
    const decoded = Buffer.from(rawText, 'base64').toString('utf8').trim()
    if (!decoded || hasControlOrReplacement(decoded)) return null
    if (Buffer.from(decoded, 'utf8').toString('base64').replace(/=+$/, '') !== rawText.replace(/=+$/, '')) {
      return null
    }
    return /[\u4e00-\u9fff]/.test(decoded) ? decoded : null
  } catch {
    return null
  }
}

/** 判断响应是否为京东评价接口（支持 URL 路径及 2026 新版 `POST /client.action` body 中的 functionId）。 */
export function isJdCommentResponse(url: string, postData?: string | null): boolean {
  if (COMMENT_API_RE.test(url)) return true
  if (url.includes('client.action') && postData) {
    return COMMENT_API_RE.test(postData)
  }
  return false
}

/** 识别商品页内嵌精简预览接口 `getLegoWareDetailComment`（仅返回约 5 条摘要，不计入完整弹窗翻页额度）。 */
export function isJdPreviewOnlyResponse(url: string, postData?: string | null): boolean {
  return /getLegoWareDetailComment/i.test(`${url} ${postData ?? ''}`)
}

/** 解包京东 fetchJSON_comment98(...) JSONP 或纯 JSON 响应 */
export function unwrapJdJsonp(raw: string): unknown | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return JSON.parse(trimmed) } catch { return null }
  }
  const start = trimmed.indexOf('(')
  const end = trimmed.lastIndexOf(')')
  if (start > 0 && end > start) {
    try { return JSON.parse(trimmed.slice(start + 1, end).trim()) } catch { return null }
  }
  return null
}

/** 规范化 2026 版 `wareAttribute`（支持字符串、对象数组 `[{"颜色":"..."}]`）为可读规格串 */
export function formatJdWareAttribute(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim()
  if (!Array.isArray(raw)) return ''
  const parts: string[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      const s = item.trim()
      if (s) parts.push(s)
      continue
    }
    const rec = asRecord(item)
    const vals = Object.values(rec)
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim())
    if (vals.length > 0) parts.push(vals.join(' '))
  }
  return parts.join(' ').trim()
}

function collectFloorCommentEntries(floors: unknown[]): Record<string, unknown>[] {
  const entries: Record<string, unknown>[] = []
  for (const floor of floors) {
    const fRec = asRecord(floor)
    if (Object.keys(asRecord(fRec.commentInfo)).length > 0) {
      entries.push(asRecord(fRec.commentInfo))
    } else if (Array.isArray(fRec.data)) {
      for (const item of fRec.data) {
        const dRec = asRecord(item)
        const nested = asRecord(dRec.commentInfo)
        entries.push(Object.keys(nested).length > 0 ? nested : dRec)
      }
    } else if (Object.keys(asRecord(asRecord(fRec.data).commentInfo)).length > 0) {
      entries.push(asRecord(asRecord(fRec.data).commentInfo))
    } else if (fRec.commentData || fRec.commentId) {
      entries.push(fRec)
    }
  }
  return entries
}

function extractFloorTags(floors: unknown[]): Array<{ name: string; count: unknown }> {
  const tags: Array<{ name: string; count: unknown }> = []
  const queue = [...floors]
  while (queue.length > 0) {
    const fRec = asRecord(queue.shift())
    const subFloors = asArray(fRec.subFloors)
    if (subFloors.length > 0) queue.push(...subFloors)

    const mId = asString(fRec.mId)
    const data = asRecord(fRec.data)
    const rawList =
      mId === 'commentlist-mixlabel'
        ? asArray(data.mixTagList)
        : mId === 'commentlist-commonlabel'
          ? asArray(data.generalTagList)
          : mId === 'commentlist-semanticslabel'
            ? asArray(data.semanticsTagList)
            : []
    for (const item of rawList) {
      const rec = asRecord(item)
      const name = (asString(rec.name) || asString(rec.tagName)).trim()
      if (!name) continue
      tags.push({ name, count: rec.count ?? rec.countText ?? rec.countStr })
    }
  }
  return tags
}

function normalizeJdAfterComment(ci: Record<string, unknown>): Record<string, unknown> {
  const afterUser = asRecord(ci.afterUserComment)
  if (Object.keys(afterUser).length > 0) return afterUser

  const afterComment = asRecord(ci.afterComment)
  if (Object.keys(afterComment).length === 0) return {}
  if (String(afterComment.textStatus ?? '1') === '0') return {}

  const content = asString(afterComment.content).trim()
  const afterImages = extractJdImages(afterComment.images ?? afterComment.pictureInfoList)
  if (!content && afterImages.length === 0) return {}
  const timeText = asString(afterComment.timeText).trim()
  const dayMatch = timeText.match(/(\d+)\s*天/)
  const afterDays = dayMatch?.[1] ? Number(dayMatch[1]) : undefined
  return {
    content,
    ...(timeText ? { created: timeText } : {}),
    ...(afterDays && Number.isFinite(afterDays) ? { afterDays } : {}),
    ...(afterImages.length > 0 ? { images: afterImages } : {})
  }
}

/** 规范化京东新版 getCommentListPage / getCommentListWithCard / getLegoWareDetailComment 为 parseJdCommentPayload 可识别结构 */
export function normalizeJdCardPayload(raw: unknown): unknown {
  const root = asRecord(raw)
  if (asArray(root.comments).length > 0) return raw
  const result = Object.keys(asRecord(root.result)).length > 0 ? asRecord(root.result) : root
  if (asArray(result.comments).length > 0) return raw

  const floors = asArray(result.floors)
  const previewList = asArray(root.commentInfoList).length > 0 ? asArray(root.commentInfoList) : asArray(result.commentInfoList)
  const entries = floors.length > 0 ? collectFloorCommentEntries(floors) : previewList.map((item) => asRecord(item))
  if (entries.length === 0) return raw

  const comments: Record<string, unknown>[] = []
  for (const ci of entries) {
    const content = (asString(ci.commentData) || asString(ci.content)).trim()
    const after = normalizeJdAfterComment(ci)
    const subComments = asArray(ci.subComments)
    const legacyReplies = asArray(ci.replies)
    const cardReplies = asArray(ci.replyList)
    const repliesRaw = subComments.length > 0 ? subComments : legacyReplies.length > 0 ? legacyReplies : cardReplies
    if (!content && Object.keys(after).length === 0 && repliesRaw.length === 0) continue

    const skuText = (
      asString(ci.productSpecifications) ||
      asString(ci.productColor) ||
      formatJdWareAttribute(ci.wareAttribute)
    ).trim()
    const avatar = ci.userImgURL ?? ci.userImgUrl ?? ci.userImageUrl
    const location = ci.location ?? ci.ipLocation ?? ci.publishArea
    const plusAvailable = ci.plusAvailable ?? (ci.plusUrl ? true : undefined)
    const id = ci.commentId ?? ci.id ?? ci.guid
    const images = extractJdImages(ci.pictureInfoList ?? ci.images)

    comments.push({
      id,
      guid: ci.guid ?? id,
      content,
      creationTime: ci.commentDate ?? ci.creationTime,
      nickname: ci.userNickName ?? ci.nickname,
      userId: ci.userId ?? ci.userPin ?? ci.pin,
      ...(avatar ? { userImageUrl: avatar } : {}),
      ...(location ? { location } : {}),
      userLevel: ci.userLevel ?? ci.userLevelName,
      ...(plusAvailable !== undefined ? { plusAvailable } : {}),
      score: ci.commentScore ?? ci.score,
      usefulVoteCount: ci.praiseCnt ?? ci.usefulVoteCount,
      replyCount: ci.replyCnt ?? ci.replyCount,
      referenceName: ci.referenceName ?? ci.wareName,
      ...(skuText ? { productColor: skuText } : {}),
      ...(images.length > 0 ? { images } : {}),
      ...(asArray(ci.wareAttribute).length > 0 ? { wareAttribute: ci.wareAttribute } : {}),
      ...(Object.keys(after).length > 0 ? { afterUserComment: after } : {}),
      ...(repliesRaw.length > 0
        ? {
            replies: repliesRaw.map((r) => {
              const rr = asRecord(r)
              return {
                id: rr.commentId ?? rr.id,
                content: rr.commentData ?? rr.content,
                nickname: rr.userNickName ?? rr.nickname,
                userId: rr.userId ?? rr.userPin ?? rr.pin,
                creationTime: rr.commentDate ?? rr.creationTime,
                usefulVoteCount: rr.praiseCnt ?? rr.usefulVoteCount
              }
            })
          }
        : {})
    })
  }

  if (comments.length === 0) return raw
  const summary =
    Object.keys(asRecord(result.productCommentSummary)).length > 0
      ? result.productCommentSummary
      : Object.keys(asRecord(result.commentSummary)).length > 0
        ? result.commentSummary
        : root.allCntStr || root.goodRate
          ? { commentCountStr: root.allCntStr, goodRateShow: root.goodRate }
          : {}
  const previewTags = asArray(root.tagStatisticsinfoList).length > 0 ? asArray(root.tagStatisticsinfoList) : asArray(result.tagStatisticsinfoList)
  const floorTags = floors.length > 0 ? extractFloorTags(floors) : []
  const tags =
    asArray(result.hotCommentTagStatistics).length > 0
      ? result.hotCommentTagStatistics
      : asArray(result.commentTags).length > 0
        ? result.commentTags
        : previewTags.length > 0
          ? previewTags.map((t) => {
              const rec = asRecord(t)
              return { name: asString(rec.name) || asString(rec.tagName), count: rec.count ?? rec.countText ?? rec.countStr }
            })
          : floorTags
  return { comments, productCommentSummary: summary, hotCommentTagStatistics: tags }
}

export function hasJdComments(payload: unknown): boolean {
  const rec = asRecord(payload)
  return (
    asArray(rec.comments).length > 0 ||
    asArray(asRecord(rec.result).comments).length > 0 ||
    asArray(asRecord(rec.data).comments).length > 0
  )
}

export function isJdAuthPayload(payload: unknown, rawText: string): boolean {
  const rec = asRecord(payload)
  const code = rec.code !== undefined && rec.code !== null ? String(rec.code).trim() : ''
  if (code === '3') return true
  return /not\s*login|未登录|请先?登录/i.test(`${asString(rec.msg)} ${asString(rec.message)} ${rawText.slice(0, 400)}`)
}

/** 识别京东登录跳转与 risk_handler / PC 频控页 / 安全验证风控门；绝不尝试破解验证码。 */
export function detectJdGate(input: { url?: string; html?: string; text?: string }): JdGateCheck {
  const url = input.url ?? ''
  if (AUTH_URL_RE.test(url)) {
    return { kind: 'auth', reason: '京东跳转登录页（passport.jd.com），请先登录或使用「评价文本导入」' }
  }
  if (RISK_MARKER_RE.test(url)) return { kind: 'risk', reason: '页面命中京东风控/频控拦截' }
  if (RISK_MARKER_RE.test(`${input.text ?? ''}\n${input.html ?? ''}`)) {
    return { kind: 'risk', reason: '京东页面返回安全验证或访问过于频繁提示' }
  }
  return { kind: 'ok' }
}

export function toJdPlaywrightCookies(header: string) {
  return header
    .split(';')
    .map((p) => p.trim())
    .map((p) => {
      const idx = p.indexOf('=')
      if (idx <= 0) return null
      const name = p.slice(0, idx).trim()
      const value = p.slice(idx + 1).trim()
      return name && value ? { name, value, domain: '.jd.com', path: '/', secure: true } : null
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
}

const GENERIC_JD_TITLE_RE = /^(?:京东\s*\(JD\.COM\)|京东|登录|安全验证|访问过于频繁|PC频控页|404)/i

export function cleanJdTitle(raw: string): string | undefined {
  const cleaned = raw
    .replace(/【[^】]*(?:图片|价格|品牌|评论|行情|报价|评测)[^】]*】/g, '')
    .replace(/\s*[-–—_]\s*京东.*$/i, '')
    .trim()
  if (!cleaned || GENERIC_JD_TITLE_RE.test(cleaned) || /正品低价、品质保障/.test(cleaned)) {
    return undefined
  }
  return cleaned
}

function parseDomDate(raw: string): string | null {
  const cleanDate = raw.replace(/^[^\d]+/, '').replace(/[年/]/g, '-').replace(/月/g, '-').replace(/日/g, '').trim()
  const d = cleanDate ? new Date(cleanDate) : null
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null
}

/** 兜底从 2026 新版评价弹窗（.jdc-pc-rate-card）、页内预览（.comment-root .list .item）或旧版 DOM 提取评价 */
export async function extractJdDomComments(page: Page, skuId: string): Promise<CollectedComment[]> {
  type DomRow = {
    id: string; text: string; sku: string; date: string; author: string
    avatar: string; likes: string; ip: string; starClass: string; after: string; replies: string[]; images: string[]
  }
  const items = await page
    .evaluate(() => {
      type ElLike = {
        getAttribute?: (name: string) => string | null
        querySelector?: (sel: string) => ElLike | null
        querySelectorAll?: (sel: string) => Iterable<ElLike>
        textContent?: string | null
      }
      const doc = (globalThis as unknown as { document?: { querySelectorAll: (s: string) => Iterable<ElLike> } }).document
      if (!doc) return [] as DomRow[]
      const txt = (node: ElLike | null | undefined, sel: string) => (node?.querySelector?.(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim()
      const attr = (node: ElLike | null | undefined, sel: string, name: string) => (node?.querySelector?.(sel)?.getAttribute?.(name) ?? '').trim()
      const imgs = (node: ElLike | null | undefined, sel: string) =>
        Array.from(node?.querySelectorAll?.(sel) ?? [])
          .map((img) => (img.getAttribute?.('src') || img.getAttribute?.('data-src') || '').trim())
          .filter(Boolean)
      const normImg = (raw: string) => (raw.startsWith('//') ? `https:${raw}` : raw)
      const rows: DomRow[] = []

      const rateCards = Array.from(doc.querySelectorAll('.jdc-pc-rate-card'))
      if (rateCards.length > 0) {
        for (const card of rateCards.slice(0, 40)) {
          const text = txt(card, '.jdc-pc-rate-card-main-desc')
          const after = txt(card, '.jdc-pc-rate-card-after')
          const replies = Array.from(card.querySelectorAll?.('.jdc-pc-rate-card-reply') ?? [])
            .map((r) => (r.textContent ?? '').replace(/\s+/g, ' ').trim())
            .filter(Boolean)
          const cardImages = imgs(card, '.jdc-pc-rate-card-images img')
          if (!text && !after && replies.length === 0 && cardImages.length === 0) continue
          const skuParts = Array.from(card.querySelectorAll?.('.jdc-pc-rate-card-user-info-size .buyed, .jdc-pc-rate-card-info .info') ?? [])
            .map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim())
            .filter(Boolean)
          rows.push({
            id: '', text, sku: skuParts.join(' '),
            date: txt(card, '.jdc-pc-rate-card-user-info-size .date') || txt(card, '.jdc-pc-rate-card-info .date'),
            author: txt(card, '.jdc-pc-rate-card-nick'),
            avatar: normImg(attr(card, '.jdc-pc-rate-card-user img', 'src')),
            likes: '', ip: '', starClass: '', after, replies, images: cardImages
          })
        }
        return rows
      }

      const previewItems = Array.from(doc.querySelectorAll('.comment-root .list .item'))
      if (previewItems.length > 0) {
        for (const item of previewItems.slice(0, 40)) {
          const text = txt(item, '.info')
          const previewImgs = imgs(item, '.imgs img')
          if (!text && previewImgs.length === 0) continue
          rows.push({
            id: '', text, sku: '', date: '',
            author: txt(item, '.nickname'),
            avatar: normImg(attr(item, '.headimg', 'src')),
            likes: '', ip: '', starClass: '', after: '', replies: [], images: previewImgs
          })
        }
        return rows
      }

      for (const node of Array.from(doc.querySelectorAll('.comment-item, [data-guid]')).slice(0, 40)) {
        const text = txt(node, '.comment-con')
        const legacyImgs = imgs(node, '.pic-list img')
        if (!text && legacyImgs.length === 0) continue
        rows.push({
          id: node.getAttribute?.('data-guid') ?? '',
          text,
          sku: txt(node, '.order-info span'),
          date: txt(node, '.order-info span:last-child'),
          author: txt(node, '.user-info, .u-name, [class*="user-name"]'),
          avatar: normImg(attr(node, '.user-info img, .u-pic img', 'src')),
          likes: txt(node, '.J-nice, .agree, .btn-agree, [class*="useful"]'),
          ip: txt(node, '.ip-location, [class*="location"]'),
          starClass: node.querySelector?.('.comment-star, [class*="star"]')?.getAttribute?.('class') ?? '',
          after: '', replies: [], images: legacyImgs
        })
      }
      return rows
    })
    .catch(() => [] as DomRow[])

  return items.map((item, idx) => {
    const rootId = item.id || `${skuId}:dom-${idx}`
    const likeMatch = item.likes.match(/(\d+)/)
    const starMatch = item.starClass.match(/star(\d)/i)
    const ipClean = item.ip.replace(/^(?:IP\s*属地|来自|属地)\s*[:：]?\s*/i, '').trim() || null
    const score = starMatch?.[1] ? Number(starMatch[1]) : 0
    const images = extractJdImages(item.images)
    const children: CollectedComment[] = []
    if (item.after) {
      children.push({
        platformCommentId: `${rootId}:append`, parentPlatformCommentId: rootId,
        text: `[买家追评] ${item.after}`, likeCount: 0, replyCount: 0, publishedAt: null, depth: 2,
        authorName: item.author || null, ...(item.avatar ? { authorAvatar: item.avatar } : {}), replies: []
      })
    }
    item.replies.forEach((replyText, rIdx) => {
      children.push({
        platformCommentId: `${rootId}:reply-${rIdx}`, parentPlatformCommentId: rootId,
        text: `[互动回复] ${replyText}`, likeCount: 0, replyCount: 0, publishedAt: null, depth: 2,
        authorName: null, replies: []
      })
    })
    return {
      platformCommentId: rootId, parentPlatformCommentId: null,
      text: item.sku ? `[规格: ${item.sku}] ${item.text || '（主评为空）'}` : item.text || '（主评为空）',
      likeCount: likeMatch?.[1] ? Number(likeMatch[1]) || 0 : 0,
      replyCount: children.length,
      publishedAt: parseDomDate(item.date),
      depth: 1,
      authorName: item.author || null,
      ...(item.avatar ? { authorAvatar: item.avatar } : {}),
      ...(ipClean ? { ipLocation: ipClean } : {}),
      ...(item.sku || score > 0 ? { authorMeta: { ...(item.sku ? { sku: item.sku } : {}), ...(score > 0 ? { score } : {}) } } : {}),
      ...(images.length > 0 ? { images } : {}),
      replies: children
    }
  })
}
