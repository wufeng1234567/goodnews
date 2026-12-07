export const RESERVED_X_PATHS = new Set([
  'home',
  'explore',
  'search',
  'notifications',
  'messages',
  'i',
  'following',
  'followers',
  'settings',
  'compose',
  'login',
  'logout',
  'signup',
  'intent',
  'tos',
  'privacy'
])

export type ParsedBloggerInputEntry = {
  handle: string
  displayName: string | null
}

/** 从链接（x.com / twitter.com）、`@handle` 或纯账号名文本中批量解析标准化 X 博主名单。 */
export function parseBloggerInput(rawText: string): ParsedBloggerInputEntry[] {
  const seen = new Set<string>()
  const out: ParsedBloggerInputEntry[] = []

  const addHandle = (rawHandle: string, displayName: string | null = null) => {
    const clean = rawHandle.trim().replace(/^@+/, '')
    if (!/^[A-Za-z0-9_]{1,30}$/.test(clean)) return
    const lower = clean.toLowerCase()
    if (RESERVED_X_PATHS.has(lower)) return
    if (seen.has(lower)) {
      if (displayName) {
        const hit = out.find((e) => e.handle.toLowerCase() === lower)
        if (hit && !hit.displayName) hit.displayName = displayName
      }
      return
    }
    seen.add(lower)
    out.push({ handle: clean, displayName: displayName?.trim() || null })
  }

  for (const line of rawText.split(/\r?\n|[,;，；]+/)) {
    const trimmed = line.trim()
    if (!trimmed) continue

    const urlMatches = [
      ...trimmed.matchAll(
        /https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,30})(?:\S*)?/gi
      )
    ]
    if (urlMatches.length > 0) {
      let leftover = trimmed
      for (const m of urlMatches) {
        if (m[0]) leftover = leftover.replace(m[0], ' ')
      }
      leftover = leftover.replace(/@[A-Za-z0-9_]{1,30}/g, '').trim()
      const guessedName = leftover.length >= 2 && leftover.length <= 40 ? leftover : null
      for (const m of urlMatches) {
        if (m[1]) addHandle(m[1], guessedName)
      }
      continue
    }

    const atMatches = [...trimmed.matchAll(/@([A-Za-z0-9_]{1,30})\b/g)]
    if (atMatches.length > 0) {
      let leftover = trimmed
      for (const m of atMatches) leftover = leftover.replace(m[0], ' ')
      leftover = leftover.trim()
      const guessedName = leftover.length >= 2 && leftover.length <= 40 ? leftover : null
      for (const m of atMatches) {
        if (m[1]) addHandle(m[1], guessedName)
      }
      continue
    }

    for (const token of trimmed.split(/\s+/)) {
      addHandle(token)
    }
  }

  return out
}

const POST_TEXT_MATCH_SQL =
  "(p.title LIKE ? ESCAPE '\\' OR p.summary LIKE ? ESCAPE '\\' OR p.zh_brief LIKE ? ESCAPE '\\' OR p.blogger_handle LIKE ? ESCAPE '\\')"

/** 为博主推文列表构建单/多词检索 WHERE 与命中词数排序子句（多词支持空格分词 OR 匹配并按命中数置顶）。 */
export function buildPostSearchClauses(rawQuery: string | undefined): {
  whereClause: string | null
  whereArgs: string[]
  orderClause: string | null
  orderArgs: string[]
} {
  const trimmed = rawQuery?.trim()
  if (!trimmed) {
    return { whereClause: null, whereArgs: [], orderClause: null, orderArgs: [] }
  }

  const seenTokens = new Set<string>()
  const tokens: string[] = []
  for (const raw of trimmed.split(/[\s,，、;；]+/)) {
    const clean = raw.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seenTokens.has(key)) continue
    seenTokens.add(key)
    tokens.push(clean)
    if (tokens.length >= 8) break
  }

  const escapeLike = (s: string) => `%${s.replace(/[\\%_]/g, '\\$&')}%`
  if (tokens.length === 1) {
    const like = escapeLike(tokens[0]!)
    return {
      whereClause: POST_TEXT_MATCH_SQL,
      whereArgs: [like, like, like, like],
      orderClause: null,
      orderArgs: []
    }
  }

  const orClauses: string[] = []
  const scoreClauses: string[] = []
  const whereArgs: string[] = []
  const orderArgs: string[] = []
  for (const token of tokens) {
    const like = escapeLike(token)
    orClauses.push(POST_TEXT_MATCH_SQL)
    whereArgs.push(like, like, like, like)
    scoreClauses.push(`(CASE WHEN ${POST_TEXT_MATCH_SQL} THEN 1 ELSE 0 END)`)
    orderArgs.push(like, like, like, like)
  }

  return {
    whereClause: `(${orClauses.join(' OR ')})`,
    whereArgs,
    orderClause: `(${scoreClauses.join(' + ')}) DESC`,
    orderArgs
  }
}
