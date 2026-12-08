export type ParsedReviewItem = {
  id: string
  parentId?: string | null
  text: string
  author: string | null
  authorUid?: string | null
  ipLocation?: string | null
  likeCount: number
  replyCount: number
  isReply: boolean
  isFollowUp?: boolean
}

export const DEFAULT_PLACEHOLDER_RE =
  /^(?:(?:此|该)?用户(?:没有|未)填写(?:任何)?(?:评价|评论|追评)|系统默认(?:好评|评价)|默认好评|暂无(?:评价|评论))(?:[，,、；;\s]*(?:系统默认(?:好评|评价)|默认好评|(?:此|该)?用户(?:没有|未)填写(?:评价|评论|追评)))*[。！!.\s]*$/

export function normalizeDedupKey(text: string): string {
  return text.toLowerCase().replace(/[\s，,。！!？?、；;：:~～"'“”‘’()（）[\]【】]+/g, '')
}

type Rec = Record<string, unknown>

const asRec = (v: unknown): Rec | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const asStr = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : ''

function parseCount(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.max(0, Math.floor(v))
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
    const m = s.match(/^([0-9]+(?:\.[0-9]+)?)\s*(k|w|万|\+)?$/)
    if (m?.[1]) {
      const n = Number(m[1])
      if (m[2] === 'k') return Math.floor(n * 1_000)
      if (m[2] === 'w' || m[2] === '万') return Math.floor(n * 10_000)
      return Math.max(0, Math.floor(n))
    }
    const num = Number(s)
    if (Number.isFinite(num)) return Math.max(0, Math.floor(num))
  }
  return 0
}

function cleanText(raw: string): string {
  const s = raw.replace(/\u200b/g, '').replace(/\s+/g, ' ').trim()
  return !s || DEFAULT_PLACEHOLDER_RE.test(s) ? '' : s
}

function stripJsonp(raw: string): string | null {
  const s = raw.replace(/^\uFEFF/, '').trim()
  if (!s) return null
  if (s.startsWith('{') || s.startsWith('[')) return s
  const m = s.match(/^(?:\/\*[\s\S]*?\*\/\s*)?(?:window\.)?[\w.$]+\s*\(([\s\S]+)\)\s*;?\s*$/)
  const inner = m?.[1]?.trim()
  return inner && (inner.startsWith('{') || inner.startsWith('[')) ? inner : null
}

function tryParseOne(raw: string): unknown | null {
  const unwrapped = stripJsonp(raw)
  if (!unwrapped) return null
  try {
    const parsed: unknown = JSON.parse(unwrapped)
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function splitJsonDocuments(rawText: string): unknown[] | null {
  const trimmed = rawText.replace(/^\uFEFF/, '').trim()
  if (!trimmed || !/[{[]/.test(trimmed)) return null
  const single = tryParseOne(trimmed)
  if (single !== null) return [single]
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length <= 1) return null
  const docs: unknown[] = []
  for (const line of lines) {
    const doc = tryParseOne(line)
    if (doc === null) return null
    docs.push(doc)
  }
  return docs.length > 0 ? docs : null
}

function parseMaybeJsonObj(v: unknown): Rec | null {
  if (typeof v === 'string' && v.trim().startsWith('{')) {
    try {
      return asRec(JSON.parse(v.trim()))
    } catch {
      return null
    }
  }
  return asRec(v)
}

class ReviewCollector {
  readonly items: ParsedReviewItem[] = []
  private readonly seen = new Set<string>()
  private seq = 0

  nextId(prefix: string, candidate?: string): string {
    this.seq += 1
    return candidate?.trim() || `${prefix}-${this.seq}`
  }

  push(item: ParsedReviewItem): boolean {
    const text = cleanText(item.text)
    const norm = normalizeDedupKey(text)
    if (!text || !norm) return false
    const key = `${item.parentId ?? 'root'}::${norm}`
    if (this.seen.has(key)) return false
    this.seen.add(key)
    this.items.push({ ...item, text })
    return true
  }
}

function collectTaobaoItems(list: unknown[], out: ReviewCollector): void {
  for (const entry of list) {
    const r = asRec(entry)
    if (!r) continue
    const rootId = out.nextId('tb', asStr(r.id) || asStr(r.rateId))
    const body = cleanText(asStr(r.feedback) || asStr(r.rateContent) || asStr(r.content))
    const sku = asStr(r.skuValueStr) || asStr(r.auctionSku)
    const likeCount = parseCount(asRec(r.interactInfo)?.likeCount ?? r.useful ?? r.likeCount)
    const author = asStr(r.userNick) || asStr(r.displayUserNick) || asStr(r.nick) || asStr(r.author) || null

    const appendRaw = r.appendedFeed ?? r.appendComment
    const appendObj = parseMaybeJsonObj(appendRaw)
    const appendText = cleanText(
      appendObj
        ? asStr(appendObj.appendedFeedback) || asStr(appendObj.appendContent) || asStr(appendObj.content)
        : typeof appendRaw === 'string' ? appendRaw : ''
    )
    const replyRaw = r.reply ?? r.sellerReply
    const replyObj = parseMaybeJsonObj(replyRaw)
    const replyText = cleanText(
      replyObj ? asStr(replyObj.content) || asStr(replyObj.text) : typeof replyRaw === 'string' ? replyRaw : ''
    )

    const rootAdded = Boolean(body) && out.push({
      id: rootId,
      parentId: null,
      text: sku ? `[规格: ${sku}] ${body}` : body,
      author,
      likeCount,
      replyCount: Math.max(parseCount(r.replyCount), (appendText ? 1 : 0) + (replyText ? 1 : 0)),
      isReply: false
    })
    const appendAdded = Boolean(appendText) && out.push({
      id: `${rootId}:append`,
      parentId: rootAdded ? rootId : null,
      text: `[追评] ${appendText}`,
      author,
      likeCount: parseCount(appendObj?.likeCount ?? appendObj?.useful),
      replyCount: 0,
      isReply: rootAdded,
      isFollowUp: true
    })
    const replyTargetId = rootAdded ? rootId : appendAdded ? `${rootId}:append` : null
    if (replyText && replyTargetId) {
      out.push({
        id: `${rootId}:reply`,
        parentId: replyTargetId,
        text: `[商家回复] ${replyText}`,
        author: '商家回复',
        likeCount: 0,
        replyCount: 0,
        isReply: true
      })
    }
  }
}

function collectJdItems(list: unknown[], out: ReviewCollector): void {
  for (const entry of list) {
    const r = asRec(entry)
    if (!r) continue
    const rootId = out.nextId('jd', asStr(r.id) || asStr(r.guid))
    const body = cleanText(asStr(r.content))
    const sku = [asStr(r.productColor), asStr(r.productSize)].filter(Boolean).join(' ')
    const author = asStr(r.nickname) || asStr(r.userNick) || asStr(r.author) || null

    const afterObj = parseMaybeJsonObj(r.afterUserComment)
    const appendText = cleanText(
      asStr(asRec(afterObj?.hAfterUserComment)?.content) || asStr(afterObj?.content) || asStr(afterObj?.text)
    )
    const afterDays = parseCount(r.afterDays ?? afterObj?.afterDays ?? afterObj?.days)
    const replyList = [...asArr(r.replies), ...asArr(r.replyList)]

    const rootAdded = Boolean(body) && out.push({
      id: rootId,
      parentId: null,
      text: sku ? `[规格: ${sku}] ${body}` : body,
      author,
      likeCount: parseCount(r.usefulVoteCount ?? r.likeCount),
      replyCount: Math.max(parseCount(r.replyCount), replyList.length + (appendText ? 1 : 0)),
      isReply: false
    })
    const appendAdded = Boolean(appendText) && out.push({
      id: `${rootId}:append`,
      parentId: rootAdded ? rootId : null,
      text: `[${afterDays > 0 ? `${afterDays}天后追评` : '买家追评'}] ${appendText}`,
      author,
      likeCount: parseCount(afterObj?.usefulVoteCount ?? afterObj?.likeCount),
      replyCount: 0,
      isReply: rootAdded,
      isFollowUp: true
    })
    const replyTargetId = rootAdded ? rootId : appendAdded ? `${rootId}:append` : null
    replyList.forEach((subRaw, idx) => {
      const sub = asRec(subRaw)
      const replyText = sub ? cleanText(asStr(sub.content) || asStr(sub.text)) : ''
      if (!sub || !replyText || !replyTargetId) return
      out.push({
        id: out.nextId(`${rootId}:r${idx}`, asStr(sub.id)),
        parentId: replyTargetId,
        text: `[互动回复] ${replyText}`,
        author: asStr(sub.nickname) || asStr(sub.author) || null,
        likeCount: parseCount(sub.usefulVoteCount ?? sub.likeCount),
        replyCount: 0,
        isReply: true
      })
    })
  }
}

function collectSocialItems(list: unknown[], out: ReviewCollector, kind: 'xhs' | 'dy' | 'bili'): void {
  const pushNode = (r: Rec, parentId: string | null) => {
    const prefix = parentId ? `${parentId}:sub` : kind
    const rawId = kind === 'bili' ? asStr(r.rpid_str) || asStr(r.rpid) : kind === 'dy' ? asStr(r.cid) : ''
    const id = out.nextId(prefix, rawId || asStr(r.id))
    const text =
      kind === 'bili' ? asStr(asRec(r.content)?.message) || asStr(r.message)
        : kind === 'dy' ? asStr(r.text) || asStr(r.content)
          : asStr(r.content) || asStr(r.text)
    const author =
      (kind === 'bili' ? asStr(asRec(r.member)?.uname)
        : kind === 'dy' ? asStr(asRec(r.user)?.nickname)
          : asStr((asRec(r.user_info) ?? asRec(r.user))?.nickname)) || asStr(r.author) || null
    const likeCount = parseCount(
      kind === 'bili' ? (r.like ?? r.likeCount) : kind === 'dy' ? (r.digg_count ?? r.likeCount) : (r.like_count ?? r.likeCount)
    )
    const subs = parentId !== null ? []
      : kind === 'bili' ? asArr(r.replies)
        : kind === 'dy' ? (Array.isArray(r.reply_comment) ? r.reply_comment : asRec(r.reply_comment) ? [r.reply_comment] : [])
          : [...asArr(r.sub_comments), ...asArr(r.subComments)]
    const rawReply = parseCount(
      kind === 'bili' ? (r.rcount ?? r.count) : kind === 'dy' ? (r.reply_comment_total ?? r.replyCount) : (r.sub_comment_count ?? r.subCommentCount)
    )
    const added = out.push({
      id, parentId, text, author, likeCount, replyCount: parentId ? 0 : Math.max(rawReply, subs.length), isReply: parentId !== null
    })
    if (added && !parentId) {
      for (const s of subs) { const sub = asRec(s); if (sub) pushNode(sub, id) }
    }
  }
  for (const entry of list) { const r = asRec(entry); if (r) pushNode(r, null) }
}

const isTaobaoItem = (r: Rec) => 'feedback' in r || 'rateContent' in r || 'appendedFeed' in r || 'skuValueStr' in r || 'auctionSku' in r
const isBiliItem = (r: Rec) => 'rpid' in r || 'rpid_str' in r || Boolean(asRec(r.content)?.message)
const isDouyinItem = (r: Rec) => 'digg_count' in r || 'reply_comment' in r || 'cid' in r
const isXhsItem = (r: Rec) => 'sub_comments' in r || 'subComments' in r || 'like_count' in r || 'note_id' in r
const isJdItem = (r: Rec) => 'usefulVoteCount' in r || 'afterUserComment' in r || 'productColor' in r || 'guid' in r

function extractFromList(list: unknown[], out: ReviewCollector, hint?: 'jd' | 'xhs' | 'dy'): void {
  const sample = list.map(asRec).find((r): r is Rec => r !== null)
  if (!sample) return
  if (isTaobaoItem(sample)) collectTaobaoItems(list, out)
  else if (isBiliItem(sample)) collectSocialItems(list, out, 'bili')
  else if (isDouyinItem(sample)) collectSocialItems(list, out, 'dy')
  else if (isJdItem(sample)) collectJdItems(list, out)
  else if (isXhsItem(sample)) collectSocialItems(list, out, 'xhs')
  else if (hint === 'jd') collectJdItems(list, out)
  else if (hint === 'xhs') collectSocialItems(list, out, 'xhs')
  else if (hint === 'dy') collectSocialItems(list, out, 'dy')
}

function extractDocument(doc: unknown, out: ReviewCollector): void {
  if (Array.isArray(doc)) return extractFromList(doc, out)
  const root = asRec(doc)
  if (!root) return
  const data = asRec(root.data)
  const tbList = asArr(data?.rateList).length
    ? asArr(data?.rateList)
    : asArr(asRec(root.rateDetail)?.rateList).length ? asArr(asRec(root.rateDetail)?.rateList) : asArr(root.rateList)
  if (tbList.length > 0) return collectTaobaoItems(tbList, out)

  const upperTop = asRec(asRec(data?.upper)?.top)
  const biliList = [
    ...(upperTop ? [upperTop] : []), ...asArr(data?.top_replies), ...asArr(data?.hots),
    ...asArr(data?.replies), ...asArr(root.top_replies), ...asArr(root.replies)
  ]
  if (biliList.some((e) => { const r = asRec(e); return r !== null && isBiliItem(r) })) {
    return collectSocialItems(biliList, out, 'bili')
  }
  if (asArr(data?.comments).length > 0) return extractFromList(asArr(data?.comments), out, 'xhs')
  if (asArr(root.comments).length > 0) {
    return extractFromList(asArr(root.comments), out, 'productCommentSummary' in root || 'hotCommentTagStatistics' in root ? 'jd' : undefined)
  }
  extractFromList([root], out)
}

export function tryParseStructuredReviewsPayload(rawText: string): ParsedReviewItem[] | null {
  const docs = splitJsonDocuments(rawText)
  if (!docs) return null
  const collector = new ReviewCollector()
  for (const doc of docs) extractDocument(doc, collector)
  return collector.items
}
