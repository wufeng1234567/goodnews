import type { Page } from 'playwright-core'
import type { CollectedComment } from './types.js'

const EXPAND_RE = /展开\s*(\d+)\s*条回复|展开更多回复|查看更多回复/
const GUARDED_MAX_CLICKS = 6

function randomInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * Math.max(1, max - min + 1))
}

async function waitExpandCooldown(page: Page, signal: AbortSignal): Promise<void> {
  if (process.env.NODE_ENV === 'test' || signal.aborted) return
  await page.waitForTimeout(randomInt(1_800, 3_200))
}

async function clickLocatorWithSubWait(page: Page, target: ReturnType<Page['locator']>, signal: AbortSignal): Promise<boolean> {
  await target.scrollIntoViewIfNeeded().catch(() => undefined)
  const responsePromise = page.waitForResponse((res) => res.url().includes('/comment/sub/page'), { timeout: 5_000 }).catch(() => null)
  const clicked = await target.click({ timeout: 3_000 }).then(() => true).catch(() => false)
  if (!clicked) return false
  if (!(await responsePromise)) await target.locator('xpath=..').click({ timeout: 2_000 }).catch(() => undefined)
  await waitExpandCooldown(page, signal)
  return true
}

/**
 * 扫描页面父评容器内「展开 N 条回复 / 查看更多回复」按钮，按父容器热度降序排列并受控点击（上限 6 次，间隔 1.8~3.2s）。
 */
export async function expandGuardedReplyButtons(
  page: Page,
  signal: AbortSignal,
  isRiskTriggered: () => boolean,
  maxClicks: number
): Promise<number> {
  const cap = Math.max(0, Math.min(GUARDED_MAX_CLICKS, Math.floor(maxClicks)))
  if (cap <= 0 || signal.aborted || isRiskTriggered()) return 0

  const ranked = await page
    .evaluate((patternSource) => {
      type DomEl = {
        textContent: string | null; children: ArrayLike<DomEl>; parentElement: DomEl | null
        closest: (s: string) => DomEl | null; querySelector: (s: string) => DomEl | null
        setAttribute: (n: string, v: string) => void
      }
      const doc = (globalThis as unknown as { document?: { querySelectorAll: (s: string) => ArrayLike<DomEl> } }).document
      if (!doc) return []
      const parseCount = (raw: string): number => {
        const text = raw.trim()
        if (!text) return 0
        const wan = text.match(/^([\d.]+)\s*(?:万|w)/i)
        if (wan?.[1]) return Math.round(Number(wan[1]) * 10_000) || 0
        const thousand = text.match(/^([\d.]+)\s*(?:k|千)/i)
        if (thousand?.[1]) return Math.round(Number(thousand[1]) * 1_000) || 0
        const n = Number(text.replace(/[,+\s]/g, ''))
        return Number.isFinite(n) ? n : 0
      }

      const re = new RegExp(patternSource)
      const matched: Array<{ idx: number; heatScore: number }> = []
      let idx = 0

      for (const el of Array.from(doc.querySelectorAll('div, span, button, a'))) {
        const text = (el.textContent ?? '').trim()
        if (!text || text.length > 36 || !re.test(text)) continue
        if (Array.from(el.children).some((ch) => re.test((ch.textContent ?? '').trim()))) continue
        const m = text.match(/展开\s*(\d+)\s*条回复/)
        const replyHint = m?.[1] ? Number(m[1]) || 0 : 1
        const parent =
          el.closest('.parent-comment, .comment-item, [class*="commentItem"], [class*="comment-item"], [data-id]') ??
          el.parentElement?.parentElement ?? el.parentElement
        const likeEl = parent?.querySelector('.like-wrapper .count, [class*="like"] [class*="count"], .like-count, [class*="likeCount"]')
        const likeScore = likeEl?.textContent ? parseCount(likeEl.textContent) : 0
        idx += 1
        el.setAttribute('data-xhs-expand-idx', String(idx))
        matched.push({ idx, heatScore: likeScore * 2 + replyHint * 3 })
      }
      return matched.sort((a, b) => b.heatScore - a.heatScore)
    }, EXPAND_RE.source)
    .catch(() => [] as Array<{ idx: number; heatScore: number }>)

  let clicked = 0
  if (ranked.length > 0) {
    for (const item of ranked) {
      if (signal.aborted || isRiskTriggered() || clicked >= cap || page.url().includes('website-login/error')) break
      const locator = page.locator(`[data-xhs-expand-idx="${item.idx}"]`).first()
      if ((await locator.count().catch(() => 0)) <= 0) continue
      if (await clickLocatorWithSubWait(page, locator, signal)) clicked += 1
    }
    return clicked
  }

  while (!signal.aborted && !isRiskTriggered() && clicked < cap && !page.url().includes('website-login/error')) {
    const numbered = page.getByText(/展开\s*\d+\s*条回复/)
    const more = page.getByText(/展开更多回复|查看更多回复/)
    const target = (await numbered.count().catch(() => 0)) > 0 ? numbered.first() : (await more.count().catch(() => 0)) > 0 ? more.first() : null
    if (!target || !(await clickLocatorWithSubWait(page, target, signal))) break
    clicked += 1
  }
  return clicked
}

/**
 * 兜底提取小红书首屏已渲染 DOM 中的父评与子评，供 API 未拦截完整时按 id/文本去重合并。
 */
export async function extractRenderedXhsDomComments(page: Page): Promise<CollectedComment[]> {
  return page
    .evaluate(() => {
      type DomEl = {
        textContent: string | null; closest: (s: string) => DomEl | null
        querySelector: (s: string) => DomEl | null; querySelectorAll: (s: string) => ArrayLike<DomEl>
        getAttribute: (n: string) => string | null
      }
      const doc = (globalThis as unknown as { document?: { querySelectorAll: (s: string) => ArrayLike<DomEl> } }).document
      if (!doc) return []
      const parseCount = (raw: string): number => {
        const text = raw.trim()
        if (!text) return 0
        const wan = text.match(/^([\d.]+)\s*(?:万|w)/i)
        if (wan?.[1]) return Math.round(Number(wan[1]) * 10_000) || 0
        const thousand = text.match(/^([\d.]+)\s*(?:k|千)/i)
        if (thousand?.[1]) return Math.round(Number(thousand[1]) * 1_000) || 0
        const n = Number(text.replace(/[,+\s]/g, ''))
        return Number.isFinite(n) ? n : 0
      }
      const pickId = (el: DomEl, fb: string): string =>
        (el.getAttribute('data-id') ?? el.getAttribute('data-comment-id') ?? el.getAttribute('id') ?? '').replace(/^comment-/, '').trim() || fb
      const pickText = (el: DomEl): string => (el.querySelector('.content, .note-text, [class*="content"]')?.textContent ?? '').trim()
      const pickLikes = (el: DomEl): number =>
        parseCount(el.querySelector('.like-wrapper .count, [class*="like"] [class*="count"], .like-count, [class*="likeCount"]')?.textContent ?? '')
      const pickAuthor = (el: DomEl) => {
        const anchor = el.querySelector('.author-wrapper a, a.name, a[href*="/user/profile/"]')
        const nameEl = anchor ?? el.querySelector('.author-wrapper .name, .author-name, .name')
        const authorName = (nameEl?.textContent ?? '').trim() || null
        const href = anchor?.getAttribute('href') ?? ''
        const uidMatch = href.match(/\/user\/profile\/([0-9a-zA-Z]+)/)
        const authorUid = uidMatch?.[1] ?? null
        const authorUrl = authorUid ? `https://www.xiaohongshu.com/user/profile/${authorUid}` : null
        const locRaw = (el.querySelector('.info .date .location, .location, [class*="location"]')?.textContent ?? '').trim()
        const ipLocation = locRaw.replace(/^(?:IP\s*属地|属地)\s*[:：]?\s*/i, '').trim() || null
        return { authorName, authorUid, authorUrl, ipLocation }
      }

      const containers = Array.from(doc.querySelectorAll('.parent-comment, [class*="parent-comment"], .comment-item')).filter((el) => {
        const parentReply = el.closest('.reply-container, [class*="reply-list"], .sub-comment')
        return !parentReply || parentReply === el
      })

      const out: CollectedComment[] = []
      const seen = new Set<string>()
      containers.forEach((rootEl, rootIdx) => {
        const rootId = pickId(rootEl, `dom-root-${rootIdx + 1}`)
        const rootText = pickText(rootEl)
        if (!rootText || seen.has(rootId)) return
        seen.add(rootId)

        const subEls = Array.from(rootEl.querySelectorAll('.reply-container .comment-item, [class*="reply-list"] [class*="comment-item"], .sub-comment, [class*="sub-comment"]'))
        const replies: CollectedComment[] = []
        const seenSub = new Set<string>()
        subEls.forEach((subEl, subIdx) => {
          if (subEl === rootEl) return
          const subId = pickId(subEl, `${rootId}-sub-${subIdx + 1}`)
          const subText = pickText(subEl)
          if (!subText || subText === rootText || seenSub.has(subId)) return
          seenSub.add(subId)
          replies.push({
            platformCommentId: subId,
            parentPlatformCommentId: rootId,
            text: subText,
            likeCount: pickLikes(subEl),
            replyCount: 0,
            publishedAt: null,
            depth: 1,
            ...pickAuthor(subEl),
            replies: []
          })
        })

        const hint = (rootEl.textContent ?? '').match(/展开\s*(\d+)\s*条回复/)
        out.push({
          platformCommentId: rootId,
          parentPlatformCommentId: null,
          text: rootText,
          likeCount: pickLikes(rootEl),
          replyCount: Math.max(replies.length, hint?.[1] ? Number(hint[1]) || 0 : 0),
          publishedAt: null,
          depth: 0,
          ...pickAuthor(rootEl),
          replies
        })
      })
      return out
    })
    .catch(() => [] as CollectedComment[])
}

export async function readNoteFromState(page: Page, noteId: string | null): Promise<Record<string, unknown> | null> {
  return page
    .evaluate((targetId) => {
      type NoteLike = {
        note_id?: string; display_title?: string; title?: string; desc?: string; time?: number
        user?: { nickname?: string }; __v_isRef?: boolean; _rawValue?: NoteLike; _value?: NoteLike
      }
      const map = (globalThis as unknown as { __INITIAL_STATE__?: { note?: { noteDetailMap?: Record<string, { note?: NoteLike }> } } })
        .__INITIAL_STATE__?.note?.noteDetailMap
      if (!map) return null
      const preferred = targetId ? map[targetId] : undefined
      for (const entry of preferred ? [preferred, ...Object.values(map)] : Object.values(map)) {
        const raw = entry?.note
        const note = raw?.__v_isRef ? (raw._rawValue ?? raw._value) : raw
        if (!note || (!note.note_id && !note.display_title && !note.desc)) continue
        return {
          note_id: note.note_id ?? targetId ?? null, display_title: note.display_title ?? null,
          title: note.title ?? null, desc: note.desc ?? null, time: note.time ?? null,
          user: { nickname: note.user?.nickname ?? null }
        }
      }
      return null
    }, noteId)
    .catch(() => null)
}
