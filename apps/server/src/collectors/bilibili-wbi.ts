import { createHash } from 'node:crypto'
import { fetch } from 'undici'
import { asRecord, asString } from './base.js'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const NAV_URL = 'https://api.bilibili.com/x/web-interface/nav'
const BUVID_URL = 'https://api.bilibili.com/x/web-frontend/getbuvid'

const WBI_KEYS_TTL_MS = 12 * 60 * 60 * 1000
const BUVID_TTL_MS = 24 * 60 * 60 * 1000

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28,
  14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21,
  56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52
] as const

export type BilibiliWbiKeys = {
  imgKey: string
  subKey: string
}

let cachedWbiKeys: (BilibiliWbiKeys & { expiresAt: number }) | null = null
let cachedBuvid3: { value: string; expiresAt: number } | null = null

export function resetBilibiliWbiCacheForTest(): void {
  cachedWbiKeys = null
  cachedBuvid3 = null
}

/** 按 B 站固定重排表对 imgKey + subKey 混淆后截取前 32 位生成 mixin_key。 */
export function getBilibiliMixinKey(imgKey: string, subKey: string): string {
  const orig = `${imgKey}${subKey}`
  let out = ''
  for (const idx of MIXIN_KEY_ENC_TAB) {
    if (idx < orig.length) out += orig[idx]
  }
  return out.slice(0, 32)
}

function extractKeyFromWbiUrl(rawUrl: string): string {
  const slash = rawUrl.lastIndexOf('/')
  const file = slash >= 0 ? rawUrl.slice(slash + 1) : rawUrl
  const dot = file.indexOf('.')
  return dot > 0 ? file.slice(0, dot) : file
}

/**
 * 纯本地计算 B 站 WBI 签名（追加 `wts` 与 MD5 `w_rid`），供匿名/免登录接口防 `-352` 拦截。
 */
export function encodeWbiParams(
  params: Record<string, string | number>,
  imgKey: string,
  subKey: string,
  nowSec?: number
): string {
  const mixinKey = getBilibiliMixinKey(imgKey, subKey)
  const wts = nowSec ?? Math.round(Date.now() / 1000)
  const merged: Record<string, string | number> = { ...params, wts }
  const chrFilter = /[!'()*]/g

  const query = Object.keys(merged)
    .sort()
    .map((key) => {
      const cleaned = String(merged[key] ?? '').replace(chrFilter, '')
      return `${encodeURIComponent(key)}=${encodeURIComponent(cleaned)}`
    })
    .join('&')

  const wRid = createHash('md5')
    .update(`${query}${mixinKey}`)
    .digest('hex')
  return `${query}&w_rid=${wRid}`
}

function mergeCookiePair(existingCookie: string | undefined, key: string, value: string): string {
  const parts = (existingCookie ?? '')
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean)
  const hasKey = parts.some((p) => p.toLowerCase().startsWith(`${key.toLowerCase()}=`))
  if (!hasKey) parts.push(`${key}=${value}`)
  return parts.join('; ')
}

/** 免登录获取 B 站匿名访客 `buvid3` 并合并入 Cookie，失败时优雅降级返回原 Cookie。 */
export async function ensureBilibiliGuestBuvid(
  signal: AbortSignal,
  existingCookie?: string
): Promise<string> {
  if (existingCookie && /(?:^|;\s*)buvid3=/i.test(existingCookie)) {
    return existingCookie
  }

  const now = Date.now()
  if (cachedBuvid3 && cachedBuvid3.expiresAt > now) {
    return mergeCookiePair(existingCookie, 'buvid3', cachedBuvid3.value)
  }

  try {
    const res = await fetch(BUVID_URL, {
      headers: {
        'user-agent': UA,
        referer: 'https://www.bilibili.com/',
        accept: 'application/json'
      },
      signal
    })
    if (!res.ok) return existingCookie ?? ''
    const json = asRecord(await res.json())
    const buvid = asString(asRecord(json.data).buvid).trim()
    if (!buvid) return existingCookie ?? ''
    cachedBuvid3 = { value: buvid, expiresAt: now + BUVID_TTL_MS }
    return mergeCookiePair(existingCookie, 'buvid3', buvid)
  } catch {
    return existingCookie ?? ''
  }
}

/** 从免登录 `/x/web-interface/nav` 提取并缓存当日 `img_key` / `sub_key`。 */
export async function getBilibiliWbiKeys(
  signal: AbortSignal,
  cookie?: string
): Promise<BilibiliWbiKeys | null> {
  const now = Date.now()
  if (cachedWbiKeys && cachedWbiKeys.expiresAt > now) {
    return { imgKey: cachedWbiKeys.imgKey, subKey: cachedWbiKeys.subKey }
  }

  try {
    const headers: Record<string, string> = {
      'user-agent': UA,
      referer: 'https://www.bilibili.com/',
      accept: 'application/json'
    }
    if (cookie) headers.cookie = cookie

    const res = await fetch(NAV_URL, { headers, signal })
    if (!res.ok) return null
    const json = asRecord(await res.json())
    const wbiImg = asRecord(asRecord(json.data).wbi_img)
    const imgUrl = asString(wbiImg.img_url)
    const subUrl = asString(wbiImg.sub_url)
    if (!imgUrl || !subUrl) return null

    const imgKey = extractKeyFromWbiUrl(imgUrl)
    const subKey = extractKeyFromWbiUrl(subUrl)
    if (!imgKey || !subKey) return null

    cachedWbiKeys = { imgKey, subKey, expiresAt: now + WBI_KEYS_TTL_MS }
    return { imgKey, subKey }
  } catch {
    return null
  }
}
