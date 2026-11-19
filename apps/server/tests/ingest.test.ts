import { afterEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { IngestService } from '../src/services/ingest/service.js'
import { hashUrl, normalizeUrl, stripHtml } from '../src/services/ingest/clean.js'
import { parseFeed } from '../src/services/ingest/rss.js'
import { parseWeiboHot } from '../src/services/ingest/sources.js'

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title><![CDATA[测试文章：AI 芯片发布]]></title>
    <link>https://example.com/a?utm_source=feed&amp;keep=1#top</link>
    <description><![CDATA[<p>正文 &amp; 内容</p>]]></description>
    <pubDate>Wed, 19 Nov 2026 10:00:00 GMT</pubDate>
  </item>
  <item>
    <title>第二篇</title>
    <link>https://example.com/b</link>
    <description>摘要</description>
  </item>
</channel></rss>`

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('parseFeed', () => {
  it('parses RSS items and strips HTML from the body', () => {
    const items = parseFeed(RSS)

    expect(items).toHaveLength(2)
    expect(items[0]?.title).toBe('测试文章：AI 芯片发布')
    expect(items[0]?.content).toBe('正文 & 内容')
    expect(items[0]?.publishedAt).toBe('2026-11-19T10:00:00.000Z')
  })
})

describe('clean helpers', () => {
  it('removes tracking parameters and fragments', () => {
    expect(normalizeUrl('https://example.com/a?utm_source=x&keep=1#top')).toBe(
      'https://example.com/a?keep=1'
    )
  })

  it('gives the same hash for the same page with different tracking params', () => {
    expect(hashUrl('https://example.com/a?utm_source=x')).toBe(
      hashUrl('https://example.com/a?from=feed')
    )
  })

  it('strips escaped HTML', () => {
    expect(stripHtml('&lt;p&gt;你好&lt;/p&gt;').trim()).toBe('你好')
  })
})

describe('parseWeiboHot', () => {
  it('maps hot words to search links', () => {
    const items = parseWeiboHot({
      data: { realtime: [{ word: '测试热搜', note: '说明', num: 12345 }] }
    })

    expect(items).toHaveLength(1)
    expect(items[0]?.title).toBe('测试热搜')
    expect(items[0]?.url).toContain('baidu.com')
    expect(items[0]?.content).toContain('需登录')
  })
})

describe('IngestService', () => {
  it('inserts on first run and counts duplicates on the second run', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(RSS, { status: 200 }))
    )

    const db = openDatabase(':memory:')
    runMigrations(db)
    const service = new IngestService(db)

    try {
      const first = await service.collectSource('src-ithome')
      expect(first?.inserted).toBe(2)
      expect(first?.failed).toBe(0)

      const second = await service.collectSource('src-ithome')
      expect(second?.inserted).toBe(0)
      expect(second?.duplicated).toBe(2)

      const docs = service.listDocuments('测试')
      expect(docs).toHaveLength(1)
      expect(docs[0]?.content).toBe('正文 & 内容')

      const sources = service.listSources()
      expect(sources.find((source) => source.id === 'src-ithome')?.lastStatus).toBe('ok')
    } finally {
      db.close()
    }
  })

  it('records a failure without throwing when the source returns no items', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>not a feed</html>', { status: 200 }))
    )

    const db = openDatabase(':memory:')
    runMigrations(db)
    const service = new IngestService(db)

    try {
      const summary = await service.collectSource('src-ithome')
      expect(summary?.failed).toBe(1)
      expect(summary?.error).toContain('没有返回条目')
    } finally {
      db.close()
    }
  })
})