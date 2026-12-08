import { resolve } from 'node:path'
import {
  SOCIAL_ACCOUNT_PLATFORMS,
  type PlatformAccountHealthStatus,
  type SocialAccountPlatform
} from '@goodnews/contracts'
import { asRecord, asString } from '../../collectors/base.js'

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const IMPORTANT_COOKIE_KEYS: Record<SocialAccountPlatform, readonly string[]> = {
  bilibili: ['SESSDATA', 'bili_jct', 'DedeUserID', 'buvid3'],
  douyin: ['sessionid', 'sessionid_ss', 'passport_uid', 'uid_tt', 'ttwid'],
  xiaohongshu: ['web_session', 'sns_web_session', 'a1', 'webId'],
  taobao: ['unb', 'lgc', '_nk_', 'tracknick', 'cookie2', '_tb_token_', 'sgcookie', '_m_h5_tk'],
  jd: ['pt_key', 'pt_pin', 'thor', 'pin', 'unick']
}

export type PlatformIdentitySnapshot = {
  nickname?: string | null
  handle?: string | null
  accountUid?: string | null
  avatarUrl?: string | null
  loginMeta?: Record<string, string | number | boolean>
}

export type PlatformSessionVerifyResult = {
  status: PlatformAccountHealthStatus
  identity?: PlatformIdentitySnapshot
  message: string
  error?: string
}

export function isSocialAccountPlatform(value: string): value is SocialAccountPlatform {
  return (SOCIAL_ACCOUNT_PLATFORMS as readonly string[]).includes(value)
}

/** 保持各平台默认账号复用历史 browser-profiles/<platform> 目录，新增多账号隔离到子目录 */
export function resolvePlatformProfileDir(
  dataDir: string,
  platform: SocialAccountPlatform,
  accountId?: string
): string {
  const cleanId = accountId?.trim()
  if (!cleanId || cleanId === 'default' || cleanId === `${platform}-default`) {
    return resolve(dataDir, 'browser-profiles', platform)
  }
  const safeSegment = cleanId.replace(/[^a-zA-Z0-9_-]/g, '') || 'extra'
  return resolve(dataDir, 'browser-profiles', platform, safeSegment)
}

export function parseCookieHeader(cookieHeader: string | null | undefined): Map<string, string> {
  const map = new Map<string, string>()
  if (!cookieHeader) return map
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const name = part.slice(0, eq).trim()
    const value = part.slice(eq + 1).trim()
    if (name && value) map.set(name, value)
  }
  return map
}

export function extractImportantCookieKeys(
  platform: SocialAccountPlatform,
  cookieHeader: string | null | undefined
): string[] {
  const map = parseCookieHeader(cookieHeader)
  return IMPORTANT_COOKIE_KEYS[platform].filter((key) => Boolean(map.get(key)))
}

/** 安全解码淘宝/京东 Cookie 中常见的 \\uXXXX 转义与 %XX URL 编码昵称 */
export function decodeTaobaoNick(raw: string): string {
  let out = raw.trim()
  if (!out) return ''
  if (out.startsWith('"') && out.endsWith('"') && out.length >= 2) {
    out = out.slice(1, -1).trim()
  }
  out = out.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16))
  )
  for (let pass = 0; pass < 2 && /%[0-9a-fA-F]{2}/.test(out); pass += 1) {
    try {
      const decoded = decodeURIComponent(out)
      if (decoded === out) break
      out = decoded
    } catch {
      break
    }
  }
  return out.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16))
  ).trim()
}

export function extractIdentityFromCookie(
  platform: SocialAccountPlatform,
  cookieHeader: string | null | undefined
): PlatformIdentitySnapshot {
  const map = parseCookieHeader(cookieHeader)
  if (platform === 'bilibili') {
    const uid = map.get('DedeUserID')?.trim()
    return uid ? { accountUid: uid } : {}
  }
  if (platform === 'douyin') {
    const uid = (map.get('passport_uid') ?? map.get('uid_tt') ?? '').trim()
    return uid ? { accountUid: uid } : {}
  }
  if (platform === 'taobao') {
    const uid = map.get('unb')?.trim() || null
    const rawNick = map.get('lgc') ?? map.get('_nk_') ?? map.get('tracknick') ?? ''
    const nick = decodeTaobaoNick(rawNick) || null
    return {
      ...(uid ? { accountUid: uid } : {}),
      ...(nick ? { nickname: nick, handle: nick } : {}),
      ...(map.has('_m_h5_tk') ? { loginMeta: { hasMtopToken: true } } : {})
    }
  }
  if (platform === 'jd') {
    const pin = decodeTaobaoNick(map.get('pt_pin') ?? map.get('pin') ?? '') || null
    const unick = decodeTaobaoNick(map.get('unick') ?? '') || pin
    return {
      ...(pin ? { accountUid: pin, handle: pin } : {}),
      ...(unick ? { nickname: unick } : {})
    }
  }
  return {}
}

function mergeIdentity(
  base: PlatformIdentitySnapshot,
  incoming?: PlatformIdentitySnapshot
): PlatformIdentitySnapshot {
  if (!incoming) return base
  const mergedMeta = { ...(base.loginMeta ?? {}), ...(incoming.loginMeta ?? {}) }
  return {
    ...(incoming.nickname || base.nickname ? { nickname: incoming.nickname || base.nickname } : {}),
    ...(incoming.handle || base.handle ? { handle: incoming.handle || base.handle } : {}),
    ...(incoming.accountUid || base.accountUid
      ? { accountUid: incoming.accountUid || base.accountUid }
      : {}),
    ...(incoming.avatarUrl || base.avatarUrl
      ? { avatarUrl: incoming.avatarUrl || base.avatarUrl }
      : {}),
    ...(Object.keys(mergedMeta).length > 0 ? { loginMeta: mergedMeta } : {})
  }
}

async function verifyBilibiliSession(
  cookieHeader: string,
  map: Map<string, string>,
  base: PlatformIdentitySnapshot,
  fetchFn: typeof fetch,
  signal: AbortSignal
): Promise<PlatformSessionVerifyResult> {
  const sess = map.get('SESSDATA')?.trim() ?? ''
  if (sess.length <= 10) {
    return { status: 'expired', identity: base, message: '缺少 B 站 SESSDATA，请重新登录', error: 'missing_sessdata' }
  }
  const res = await fetchFn('https://api.bilibili.com/x/web-interface/nav', {
    method: 'GET',
    headers: { cookie: cookieHeader, 'user-agent': DESKTOP_UA, referer: 'https://www.bilibili.com/' },
    signal
  })
  const rec = asRecord(await res.json().catch(() => null))
  const data = asRecord(rec.data)
  if (rec.code === 0 && data.isLogin === true) {
    const uname = asString(data.uname).trim() || null
    const uid = data.mid !== undefined && data.mid !== null ? String(data.mid) : null
    const face = asString(data.face).trim() || null
    const level = asRecord(data.level_info).current_level
    const vipLabel = asString(asRecord(data.vip_label).text).trim()
    const isVip = data.vipStatus === 1
    return {
      status: 'ready',
      identity: mergeIdentity(base, {
        ...(uname ? { nickname: uname, handle: uname } : {}),
        ...(uid ? { accountUid: uid } : {}),
        ...(face ? { avatarUrl: face } : {}),
        loginMeta: {
          ...(typeof level === 'number' ? { level } : {}),
          ...(isVip ? { isVip: true } : {}),
          ...(vipLabel ? { vipLabel } : {})
        }
      }),
      message: uname ? `B 站登录有效（${uname}）` : 'B 站登录有效'
    }
  }
  if (rec.code === -101 || data.isLogin === false) {
    return {
      status: 'expired',
      identity: base,
      message: 'B 站登录态已过期，请重新登录',
      error: asString(rec.message) || 'not_login'
    }
  }
  return { status: 'unknown', identity: base, message: `B 站校验返回状态 HTTP ${res.status}` }
}

async function verifyDouyinSession(
  cookieHeader: string,
  map: Map<string, string>,
  base: PlatformIdentitySnapshot,
  fetchFn: typeof fetch,
  signal: AbortSignal
): Promise<PlatformSessionVerifyResult> {
  const session = (map.get('sessionid') ?? map.get('sessionid_ss') ?? '').trim()
  if (session.length <= 10) {
    return { status: 'expired', identity: base, message: '缺少抖音登录态 sessionid', error: 'missing_sessionid' }
  }
  const res = await fetchFn('https://www.douyin.com/passport/web/account/info/?aid=6383', {
    method: 'GET',
    headers: { cookie: cookieHeader, 'user-agent': DESKTOP_UA, referer: 'https://www.douyin.com/' },
    signal
  }).catch(() => null)
  const rec = res ? asRecord(await res.json().catch(() => null)) : {}
  const data = asRecord(rec.data)
  if (rec.message === 'success' && Object.keys(data).length > 0) {
    const nickname = (asString(data.screen_name) || asString(data.name)).trim() || null
    const rawUid = data.user_id_str ?? data.user_id ?? data.uid
    const uid = rawUid !== undefined && rawUid !== null && String(rawUid).trim() ? String(rawUid).trim() : null
    const secUid = asString(data.sec_user_id).trim() || null
    const avatar = asString(data.avatar_url).trim() || null
    const mobile = asString(data.mobile).trim()
    return {
      status: 'ready',
      identity: mergeIdentity(base, {
        ...(nickname ? { nickname } : {}),
        ...(uid ? { accountUid: uid } : {}),
        ...(secUid ? { handle: secUid } : {}),
        ...(avatar ? { avatarUrl: avatar } : {}),
        ...(mobile ? { loginMeta: { mobile } } : {})
      }),
      message: nickname ? `抖音登录有效（${nickname}）` : '抖音登录有效'
    }
  }
  const serialized = JSON.stringify(rec)
  if (
    asString(rec.message) === 'error' ||
    data.error_code === 8 ||
    /not\s*login|session.*expired|未登录/i.test(serialized)
  ) {
    return { status: 'expired', identity: base, message: '抖音登录态已过期，请重新登录', error: 'not_login' }
  }
  return {
    status: 'ready',
    identity: base,
    message: 'Cookie 含有效 sessionid（接口未返回详情，可点击浏览器登录补齐昵称）'
  }
}

async function verifyXiaohongshuSession(
  cookieHeader: string,
  map: Map<string, string>,
  base: PlatformIdentitySnapshot,
  fetchFn: typeof fetch,
  signal: AbortSignal
): Promise<PlatformSessionVerifyResult> {
  const session = (map.get('web_session') ?? map.get('sns_web_session') ?? '').trim()
  if (session.length < 10) {
    return { status: 'expired', identity: base, message: '缺少小红书 web_session，请重新登录', error: 'missing_web_session' }
  }
  const headers = { cookie: cookieHeader, 'user-agent': DESKTOP_UA, referer: 'https://www.xiaohongshu.com/' }
  const res = await fetchFn('https://edith.xiaohongshu.com/api/sns/web/v2/user/me', {
    method: 'GET',
    headers,
    signal
  }).catch(() => null)
  if (res) {
    if (res.status === 461 || res.status === 471) {
      return { status: 'cooldown', identity: base, message: '小红书账号接口触发风控限流，建议暂缓请求', error: `HTTP_${res.status}` }
    }
    const rec = asRecord(await res.json().catch(() => null))
    const data = asRecord(rec.data)
    if (rec.code === 300013) {
      return { status: 'cooldown', identity: base, message: '小红书返回 300013 风控冷却，建议暂缓采集', error: '300013' }
    }
    if (data.guest === true || rec.code === -100) {
      return { status: 'expired', identity: base, message: '小红书当前为游客态或登录已失效，请重新扫码登录', error: 'guest_or_expired' }
    }
    const userId = asString(data.user_id).trim() || null
    const nickname = asString(data.nickname).trim() || null
    if (data.guest === false && (userId || nickname)) {
      const redId = asString(data.red_id).trim()
      const avatar = (asString(data.images) || asString(data.imageb)).trim() || null
      return {
        status: 'ready',
        identity: mergeIdentity(base, {
          ...(nickname ? { nickname } : {}),
          ...(userId ? { accountUid: userId } : {}),
          ...(redId ? { handle: redId } : {}),
          ...(avatar ? { avatarUrl: avatar } : {}),
          loginMeta: { guest: false, ...(redId ? { redId } : {}) }
        }),
        message: nickname ? `小红书登录有效（${nickname}）` : '小红书登录有效'
      }
    }
  }

  const pageRes = await fetchFn('https://www.xiaohongshu.com/explore', { method: 'GET', headers, signal }).catch(() => null)
  if (pageRes?.ok) {
    const html = await pageRes.text().catch(() => '')
    const match = html.match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\})\s*<\/script>/i)
    if (match?.[1]) {
      const parsed = (() => {
        try {
          return JSON.parse(match[1].replace(/\bundefined\b/g, 'null')) as unknown
        } catch {
          return null
        }
      })()
      const userInfo = asRecord(asRecord(asRecord(parsed).user).userInfo)
      if (userInfo.guest === true) {
        return { status: 'expired', identity: base, message: '小红书页面处于游客会话，请重新登录', error: 'guest_session' }
      }
      const userId = (asString(userInfo.userId) || asString(userInfo.user_id)).trim() || null
      const nickname = asString(userInfo.nickname).trim() || null
      if (userInfo.guest === false && (userId || nickname)) {
        const redId = asString(userInfo.redId).trim()
        return {
          status: 'ready',
          identity: mergeIdentity(base, {
            ...(nickname ? { nickname } : {}),
            ...(userId ? { accountUid: userId } : {}),
            ...(redId ? { handle: redId } : {}),
            loginMeta: { guest: false, ...(redId ? { redId } : {}) }
          }),
          message: nickname ? `小红书登录有效（${nickname}）` : '小红书登录有效'
        }
      }
    }
  }

  return { status: 'unknown', identity: base, message: '含 web_session 但接口未返回明确身份（建议用浏览器登录直接识别）' }
}

async function verifyTaobaoSession(
  cookieHeader: string,
  map: Map<string, string>,
  base: PlatformIdentitySnapshot,
  fetchFn: typeof fetch,
  signal: AbortSignal
): Promise<PlatformSessionVerifyResult> {
  const hasUser = ['unb', 'lgc', '_nk_', 'tracknick'].some((k) => Boolean(map.get(k)?.trim()))
  const hasSession = ['cookie2', '_tb_token_', 'sgcookie'].some((k) => (map.get(k)?.trim().length ?? 0) >= 6)
  if (!hasUser || !hasSession) {
    return { status: 'expired', identity: base, message: '缺少淘宝有效用户凭据，请重新登录', error: 'missing_taobao_keys' }
  }
  const res = await fetchFn('https://i.taobao.com/my_taobao.htm', {
    method: 'GET',
    redirect: 'manual',
    headers: { cookie: cookieHeader, 'user-agent': DESKTOP_UA, referer: 'https://www.taobao.com/' },
    signal
  }).catch(() => null)
  if (!res) {
    return { status: 'unknown', identity: base, message: '无法连接淘宝校验页，请稍后重试' }
  }
  const location = res.headers.get('location') ?? ''
  if (res.status >= 300 && res.status < 400 && /login\.taobao|login\.tmall|passport\.taobao/i.test(location)) {
    return { status: 'expired', identity: base, message: '淘宝/天猫登录态已过期，请重新登录', error: 'redirect_login' }
  }
  if (res.ok) {
    const html = await res.text().catch(() => '')
    const nickMatch = html.match(/"nick"\s*:\s*"([^"]{1,60})"/)?.[1]
    const extraNick = nickMatch ? decodeTaobaoNick(nickMatch) : null
    const merged = mergeIdentity(base, extraNick ? { nickname: extraNick } : undefined)
    return {
      status: 'ready',
      identity: merged,
      message: merged.nickname ? `淘宝/天猫登录有效（${merged.nickname}）` : '淘宝/天猫登录有效'
    }
  }
  return { status: 'unknown', identity: base, message: `淘宝校验返回 HTTP ${res.status}` }
}

async function verifyJdSession(
  cookieHeader: string,
  map: Map<string, string>,
  base: PlatformIdentitySnapshot,
  fetchFn: typeof fetch,
  signal: AbortSignal
): Promise<PlatformSessionVerifyResult> {
  const ptKey = map.get('pt_key')?.trim() ?? ''
  const ptPin = map.get('pt_pin')?.trim() ?? ''
  const thor = map.get('thor')?.trim() ?? ''
  const hasJdUser = ['pin', 'unick', 'pt_pin'].some((k) => Boolean(map.get(k)?.trim()))
  if (!((ptKey.length >= 10 && ptPin.length > 0) || (thor.length > 0 && hasJdUser))) {
    return { status: 'expired', identity: base, message: '缺少京东 pt_key/thor 登录态，请重新登录', error: 'missing_jd_keys' }
  }
  const apiRes = await fetchFn('https://me-api.jd.com/user_new/info/GetJDUserInfoUnion', {
    method: 'GET',
    headers: { cookie: cookieHeader, 'user-agent': DESKTOP_UA, referer: 'https://home.jd.com/' },
    signal
  }).catch(() => null)
  if (apiRes) {
    const rec = asRecord(await apiRes.json().catch(() => null))
    const retcode = rec.retcode !== undefined && rec.retcode !== null ? String(rec.retcode) : ''
    const userInfo = asRecord(asRecord(rec.data).userInfo)
    const baseInfo = asRecord(userInfo.baseInfo)
    if (retcode === '0' && Object.keys(baseInfo).length > 0) {
      const nickname = asString(baseInfo.nickname).trim() || null
      const curPin = asString(baseInfo.curPin).trim() || null
      const avatar = asString(baseInfo.headImageUrl).trim() || null
      const levelName = asString(baseInfo.levelName).trim()
      const isPlus = userInfo.isPlusVip === true || Boolean(userInfo.plusState)
      return {
        status: 'ready',
        identity: mergeIdentity(base, {
          ...(nickname ? { nickname } : {}),
          ...(curPin ? { handle: curPin, accountUid: curPin } : {}),
          ...(avatar ? { avatarUrl: avatar } : {}),
          loginMeta: {
            ...(levelName ? { levelName } : {}),
            ...(typeof baseInfo.userLevel === 'number' ? { userLevel: baseInfo.userLevel } : {}),
            ...(isPlus ? { isPlus: true } : {})
          }
        }),
        message: nickname || curPin ? `京东登录有效（${nickname ?? curPin}）` : '京东登录有效'
      }
    }
    if (retcode === '1001' || /not\s*login|未登录/i.test(JSON.stringify(rec))) {
      return { status: 'expired', identity: base, message: '京东登录态已过期，请重新登录', error: 'not_login' }
    }
  }

  const homeRes = await fetchFn('https://home.jd.com/', {
    method: 'GET',
    redirect: 'manual',
    headers: { cookie: cookieHeader, 'user-agent': DESKTOP_UA },
    signal
  }).catch(() => null)
  if (homeRes) {
    const location = homeRes.headers.get('location') ?? ''
    if (homeRes.status >= 300 && homeRes.status < 400 && /passport\.jd\.com|plogin\.m\.jd\.com/i.test(location)) {
      return { status: 'expired', identity: base, message: '京东登录态已过期（跳转登录页）', error: 'redirect_login' }
    }
    if (homeRes.ok) {
      return { status: 'ready', identity: base, message: base.nickname ? `京东登录有效（${base.nickname}）` : '京东登录有效' }
    }
  }
  return { status: 'unknown', identity: base, message: '京东接口未返回账号详情，可点击浏览器登录测试' }
}

/** 探测五大平台 Cookie 是否有效，并尽可能拉取完整明牌用户信息与会员属性 */
export async function verifyPlatformSession(
  platform: SocialAccountPlatform,
  cookieHeader: string,
  options?: { fetchFn?: typeof fetch; signal?: AbortSignal }
): Promise<PlatformSessionVerifyResult> {
  const fetchFn = options?.fetchFn ?? fetch
  const timeout = AbortSignal.timeout(10_000)
  const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  const map = parseCookieHeader(cookieHeader)
  const base = extractIdentityFromCookie(platform, cookieHeader)

  try {
    if (platform === 'bilibili') return await verifyBilibiliSession(cookieHeader, map, base, fetchFn, signal)
    if (platform === 'douyin') return await verifyDouyinSession(cookieHeader, map, base, fetchFn, signal)
    if (platform === 'xiaohongshu') return await verifyXiaohongshuSession(cookieHeader, map, base, fetchFn, signal)
    if (platform === 'taobao') return await verifyTaobaoSession(cookieHeader, map, base, fetchFn, signal)
    return await verifyJdSession(cookieHeader, map, base, fetchFn, signal)
  } catch (error) {
    return {
      status: 'unknown',
      identity: base,
      message: `校验请求失败：${error instanceof Error ? error.message : '网络异常'}`,
      error: error instanceof Error ? error.message : 'verify_failed'
    }
  }
}
