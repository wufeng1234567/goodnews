import { describe, expect, it } from 'vitest'
import { fallbackParse } from '../src/services/diagnosis/parser.js'
import {
  buildManualSearchLinks,
  parseBingHtml,
  parseDuckDuckGoHtml,
  parseSogouHtml
} from '../src/services/diagnosis/search.js'

describe('diagnosis parser', () => {
  it('extracts entities and atomic claims without an LLM', () => {
    const parsed = fallbackParse(
      '2024年9月27日，中国人民银行宣布下调存款准备金率0.5个百分点。近日有媒体报道此事。'
    )

    expect(parsed.entities.some((entity) => entity.name.includes('中国人民银行'))).toBe(true)
    expect(parsed.entities.some((entity) => entity.name.includes('2024年9月27日'))).toBe(true)
    expect(parsed.entities.some((entity) => entity.name.includes('0.5个百分点'))).toBe(true)
    expect(parsed.claims.length).toBeGreaterThanOrEqual(1)
  })
})

describe('search parsers', () => {
  it('parses bing result blocks', () => {
    const html =
      '<li class="b_algo"><h2><a href="https://www.gov.cn/a.htm">标题</a></h2><p>摘要</p></li>'
    const hits = parseBingHtml(html)

    expect(hits[0]).toMatchObject({
      title: '标题',
      url: 'https://www.gov.cn/a.htm',
      sourceTier: 'official'
    })
  })

  it('parses sogou result blocks', () => {
    const html = '<h3><a href="https://www.pbc.gov.cn/a.htm">央行公告</a></h3>'
    const hits = parseSogouHtml(html)

    expect(hits[0]).toMatchObject({
      title: '央行公告',
      url: 'https://www.pbc.gov.cn/a.htm'
    })
  })

  it('parses duckduckgo redirect links', () => {
    const html =
      '<div class="result__body"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.gov.cn%2Fb.htm">标题</a><a class="result__snippet">摘要</a></div>'
    const hits = parseDuckDuckGoHtml(html)

    expect(hits[0]?.url).toBe('https://www.gov.cn/b.htm')
  })
})

describe('manual search links', () => {
  it('builds official search entries with encoded keywords', () => {
    const links = buildManualSearchLinks(['中国人民银行', '存款准备金率'])

    expect(links).toHaveLength(3)
    expect(links[0]?.url).toContain('sousuo.www.gov.cn')
    expect(links[0]?.url).toContain(encodeURIComponent('中国人民银行'))
  })
})