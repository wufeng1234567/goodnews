import { describe, expect, it, vi } from 'vitest'
import type * as Undici from 'undici'
import { Response, fetch } from 'undici'
import { TOOL_MAP, toLlmTools } from '../src/agent/tools.js'
import { searchWeb } from '../src/services/diagnosis/search.js'
import { cleanWikiText, fetchWiki } from '../src/services/wiki/service.js'

vi.mock('undici', async (importOriginal) => {
  const actual = await importOriginal<typeof Undici>()
  return { ...actual, fetch: vi.fn() }
})

vi.mock('../src/services/diagnosis/search.js', () => ({
  searchWeb: vi.fn(async () => [])
}))

describe('cleanWikiText', () => {
  it('strips markup, references and site notices', () => {
    const raw =
      '<div>咖啡<sup>[1]</sup>是一种<strong>饮品</strong>。[编辑] 以上内容由网友提供。</div>'
    const cleaned = cleanWikiText(raw)

    expect(cleaned).toContain('咖啡')
    expect(cleaned).toContain('饮品')
    expect(cleaned).not.toContain('<')
    expect(cleaned).not.toContain('[1]')
    expect(cleaned).not.toContain('[编辑]')
    expect(cleaned).not.toContain('以上内容由')
  })

  it('decodes common html entities and collapses whitespace', () => {
    expect(cleanWikiText('A &amp; B&nbsp;&nbsp; C')).toBe('A & B C')
  })

  it('truncates long text with an ellipsis', () => {
    expect(cleanWikiText('字'.repeat(50), 10)).toBe(`${'字'.repeat(10)}…`)
  })

  it('strips baike reference numbers after punctuation', () => {
    expect(cleanWikiText('咖啡是一种饮品。55全球广泛饮用。')).toBe('咖啡是一种饮品。全球广泛饮用。')
  })

  it('returns empty string for empty input', () => {
    expect(cleanWikiText('   ')).toBe('')
  })
})

describe('fetchWiki', () => {
  it('parses wikipedia and baidu entries', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            query: { pages: { '1': { title: '咖啡', extract: '咖啡是一种饮品。[1]' } } }
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          '<html><body><h1>咖啡</h1><div class="lemma-summary">咖啡是<b>饮品</b>。</div></body></html>',
          { status: 200 }
        )
      )

    const entries = await fetchWiki('咖啡')

    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({ source: 'wikipedia', status: 'ok', title: '咖啡' })
    expect(entries[0]?.summary).not.toContain('[1]')
    expect(entries[0]?.summary).toContain('饮品')
    expect(entries[1]).toMatchObject({ source: 'baidu', status: 'ok', title: '咖啡' })
    expect(entries[1]?.summary).toContain('饮品')
  })

  it('marks a blocked source as failed without breaking the other', async () => {
    vi.mocked(fetch)
      .mockRejectedValueOnce(new Error('network blocked'))
      .mockResolvedValueOnce(
        new Response(
          '<html><body><h1>咖啡</h1><div class="lemma-summary">百度摘要</div></body></html>',
          { status: 200 }
        )
      )

    const entries = await fetchWiki('咖啡')

    expect(entries[0]).toMatchObject({ source: 'wikipedia', status: 'failed' })
    expect(entries[1]).toMatchObject({ source: 'baidu', status: 'ok' })
  })

  it('reports empty when a page has no summary', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ query: { pages: { '-1': { missing: '' } } } }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response('<html><body><h1>不存在</h1></body></html>', { status: 200 })
      )

    const entries = await fetchWiki('不存在')

    expect(entries[0]?.status).toBe('empty')
    expect(entries[1]?.status).toBe('empty')
  })

  it('parses the mobile baike layout and strips pinyin', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ query: { pages: { '-1': { missing: '' } } } }), {
          status: 200
        })
      )
      .mockResolvedValueOnce(
        new Response(
          '<html><body><div class="index_lemmaTitle__x">咖啡[kā fēi]</div>' +
            '<div class="index_summary__y">咖啡是一种饮品。55全球广泛饮用。</div></body></html>',
          { status: 200 }
        )
      )

    const entries = await fetchWiki('咖啡')

    expect(entries[1]?.status).toBe('ok')
    expect(entries[1]?.title).toBe('咖啡')
    expect(entries[1]?.summary).not.toContain('55')
    expect(entries[1]?.summary).toContain('全球广泛饮用')
  })

  it('falls back to the search chain when direct fetch is blocked', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response('', { status: 403 }))
    vi.mocked(searchWeb).mockImplementation(async (query: string) =>
      query.includes('baike.baidu.com')
        ? [
            {
              title: '咖啡_百度百科',
              url: 'https://baike.baidu.com/item/咖啡',
              snippet: '咖啡是以咖啡豆为原料制成的饮品。',
              sourceName: '百度百科',
              sourceTier: 'other' as const,
              publishedAt: null
            }
          ]
        : []
    )

    const entries = await fetchWiki('咖啡')

    expect(entries[0]?.status).toBe('failed')
    expect(entries[1]).toMatchObject({ source: 'baidu', status: 'ok' })
    expect(entries[1]?.message).toContain('搜索结果')

    vi.mocked(searchWeb).mockResolvedValue([])
  })
})

describe('fetch_wiki tool', () => {
  it('is registered with a keyword schema', () => {
    expect(TOOL_MAP.has('fetch_wiki')).toBe(true)

    const tool = toLlmTools().find((item) => item.function.name === 'fetch_wiki')
    expect(tool).toBeTruthy()
    expect(tool?.function.parameters).toMatchObject({
      type: 'object',
      required: ['keyword']
    })
  })
})