import { parseHTML } from 'linkedom'
import { proxyFetch } from '../../infra/net/proxy.js'
import { searchWeb } from '../diagnosis/search.js'

export type WikiSource = 'wikipedia' | 'baidu'

export type WikiEntry = {
  source: WikiSource
  title: string
  summary: string
  url: string
  status: 'ok' | 'empty' | 'failed' | 'timeout'
  message: string | null
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

const REQUEST_TIMEOUT_MS = 10_000
const SUMMARY_LIMIT = 800

const HTML_ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&ensp;': ' ',
  '&emsp;': ' ',
  '&thinsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&ldquo;': '“',
  '&rdquo;': '”',
  '&mdash;': '—',
  '&middot;': '·'
}

/**
 * 百科正文清洗：去脚本/样式/角标/编辑按钮/站方声明，压空白并按长度截断。
 * 纯函数，便于单测。
 */
export function cleanWikiText(raw: string, limit = SUMMARY_LIMIT): string {
  let text = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[编辑[^\]]*\]/g, ' ')
    .replace(/\[\d+\]/g, ' ')
    .replace(/以上内容由[^。]*提供[。]?/g, ' ')
    .replace(/百度百科内容由网友共同编辑[^。]*[。]?/g, ' ')

  for (const [entity, value] of Object.entries(HTML_ENTITIES)) {
    text = text.split(entity).join(value)
  }

  text = text
    .replace(/([。；，、])\s*\d{1,3}(?=[\u4e00-\u9fa5])/g, '$1')
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) =>
      String.fromCharCode(Number.parseInt(code, 16))
    )

  text = text
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()

  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function wikipediaLang(keyword: string): 'zh' | 'en' {
  const hasChinese = /[\u4e00-\u9fa5]/.test(keyword)
  return hasChinese ? 'zh' : 'en'
}

/**
 * 直连失败时的降级：用现有检索链按 site: 限定找词条，取标题与摘要。
 * 结果会标注「经搜索结果获取」，不伪装成直连抓取。
 */
async function searchFallback(
  source: WikiSource,
  keyword: string,
  signal: AbortSignal | undefined
): Promise<WikiEntry | null> {
  const site = source === 'baidu' ? 'baike.baidu.com' : 'zh.wikipedia.org'
  const label = source === 'baidu' ? '百度百科' : '维基百科'

  try {
    const fallbackSignal =
      signal && !signal.aborted ? signal : AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    const hits = await searchWeb(`site:${site} ${keyword}`, fallbackSignal)
    const hit = hits.find((item) => item.url.includes(site))
    if (!hit) return null

    const summary = cleanWikiText(hit.snippet)
    if (!summary) return null

    const title = cleanWikiText(hit.title.replace(/[-_|]?\s*(百度百科|维基百科).*$/, ''))
    return {
      source,
      title: title || keyword,
      summary,
      url: hit.url,
      status: 'ok',
      message: `直连受限，已通过搜索结果获取${label}摘要`
    }
  } catch {
    return null
  }
}

async function failWithFallback(
  source: WikiSource,
  keyword: string,
  signal: AbortSignal | undefined,
  failure: WikiEntry
): Promise<WikiEntry> {
  const fallback = await searchFallback(source, keyword, signal)
  return fallback ?? failure
}

async function fetchWikipedia(
  keyword: string,
  signal: AbortSignal | undefined
): Promise<WikiEntry> {
  const lang = wikipediaLang(keyword)
  const url =
    `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1` +
    `&explaintext=1&redirects=1&format=json&origin=*&titles=${encodeURIComponent(keyword)}`

  try {
    const response = await proxyFetch(
      url,
      {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      },
      { mode: 'force' }
    )

    if (!response.ok) {
      return failWithFallback('wikipedia', keyword, signal, {
        source: 'wikipedia',
        title: keyword,
        summary: '',
        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(keyword)}`,
        status: 'failed',
        message: `HTTP ${response.status}`
      })
    }

    const payload = (await response.json()) as {
      query?: { pages?: Record<string, { title?: string; extract?: string; missing?: string }> }
    }
    const pages = payload.query?.pages ?? {}
    const page = Object.values(pages)[0]
    const summary = cleanWikiText(page?.extract ?? '')

    if (!page || page.missing !== undefined || !summary) {
      return {
        source: 'wikipedia',
        title: page?.title ?? keyword,
        summary: '',
        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(keyword)}`,
        status: 'empty',
        message: '未找到对应词条'
      }
    }

    return {
      source: 'wikipedia',
      title: page.title ?? keyword,
      summary,
      url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title ?? keyword)}`,
      status: 'ok',
      message: null
    }
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    return failWithFallback('wikipedia', keyword, signal, {
      source: 'wikipedia',
      title: keyword,
      summary: '',
      url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(keyword)}`,
      status: timedOut ? 'timeout' : 'failed',
      message: timedOut
        ? '维基百科请求超时（部分网络环境不可达）'
        : error instanceof Error
          ? error.message
          : '维基百科请求失败'
    })
  }
}

async function fetchBaidu(keyword: string, signal: AbortSignal | undefined): Promise<WikiEntry> {
  const url = `https://wapbaike.baidu.com/item/${encodeURIComponent(keyword)}`

  try {
    const response = await proxyFetch(
      url,
      {
        headers: {
          'user-agent': MOBILE_UA,
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
          referer: 'https://baike.baidu.com/',
          'cache-control': 'no-cache'
        },
        signal: signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      },
      { mode: 'direct' }
    )

    if (!response.ok) {
      return failWithFallback('baidu', keyword, signal, {
        source: 'baidu',
        title: keyword,
        summary: '',
        url,
        status: 'failed',
        message: `HTTP ${response.status}`
      })
    }

    const html = await response.text()
    const { document } = parseHTML(html)
    const titleNode = document.querySelector('[class*="lemmaTitle"], h1')
    const summaryNode = document.querySelector(
      '[class*="lemmaSummary"], .lemma-summary, .J-summary, [class*="summary"]'
    )
    const descNode = document.querySelector('[class*="lemmaDesc"]')

    const rawTitle = cleanWikiText(titleNode?.textContent ?? keyword).replace(/\[[^\]]*\]/g, '')
    const title = rawTitle.trim() || keyword
    const summary = cleanWikiText(summaryNode?.textContent ?? descNode?.textContent ?? '')

    if (!summary) {
      return {
        source: 'baidu',
        title,
        summary: '',
        url,
        status: 'empty',
        message: '页面未解析到词条摘要'
      }
    }

    return { source: 'baidu', title, summary, url, status: 'ok', message: null }
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    return failWithFallback('baidu', keyword, signal, {
      source: 'baidu',
      title: keyword,
      summary: '',
      url,
      status: timedOut ? 'timeout' : 'failed',
      message: timedOut
        ? '百度百科请求超时'
        : error instanceof Error
          ? error.message
          : '百度百科请求失败'
    })
  }
}

/** 并行抓取维基百科与百度百科，任一失败只影响自己那一条。 */
export async function fetchWiki(
  keyword: string,
  options: { sources?: WikiSource[]; signal?: AbortSignal } = {}
): Promise<WikiEntry[]> {
  const sources = options.sources?.length ? options.sources : (['wikipedia', 'baidu'] as WikiSource[])
  const tasks = sources.map((source) =>
    source === 'wikipedia'
      ? fetchWikipedia(keyword, options.signal)
      : fetchBaidu(keyword, options.signal)
  )

  return Promise.all(tasks)
}