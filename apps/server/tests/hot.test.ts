import { describe, expect, it } from 'vitest'
import {
  cleanHotUrl,
  dedupeByTitle,
  filterHotItems,
  interleave,
  parseBilibiliItems,
  type HotItem
} from '../src/services/hot/service.js'
import { semanticFilter } from '../src/services/hot/classify.js'
import type { LlmClient } from '../src/services/llm/client.js'
import { TOOLS, type ToolContext } from '../src/agent/tools.js'

function item(title: string, summary: string, url: string): HotItem {
  return {
    title,
    summary,
    source: '今日头条热榜',
    url,
    publishedAt: null,
    provider: 'toutiao-hot',
    sourceLinkResolved: true
  }
}

const items = [
  item('某芯片发布', '科技新闻', 'https://www.toutiao.com/trending/1/?log_pb=xx&topic_id=1'),
  item('中俄元首会晤', '时政新闻', 'https://www.toutiao.com/trending/2/?log_pb=yy&rank=1')
]

describe('filterHotItems', () => {
  it('keeps only matching items', () => {
    const result = filterHotItems(items, '芯片')

    expect(result.items).toHaveLength(1)
    expect(result.warnings).toEqual([])
  })

  it('returns an empty list instead of the whole board when nothing matches', () => {
    const result = filterHotItems(items, '人工智能')

    expect(result.items).toEqual([])
    expect(result.warnings).toContain('keyword_not_in_hot_board')
  })

  it('returns the whole board when the keyword is empty', () => {
    const result = filterHotItems(items, '  ')

    expect(result.items).toHaveLength(2)
    expect(result.warnings).toEqual([])
  })

  it('requires every term to appear when the keyword has several words', () => {
    const result = filterHotItems(items, '中俄 会晤')

    expect(result.items).toHaveLength(1)
    expect(result.items[0]?.title).toContain('中俄')
  })

  it('treats generic words as no keyword', () => {
    expect(filterHotItems(items, '今天的热点').items).toHaveLength(2)
    expect(filterHotItems(items, '热榜').items).toHaveLength(2)
  })

  it('strips the generic suffix but keeps the real topic', () => {
    const result = filterHotItems(items, '科技热搜')

    expect(result.items).toHaveLength(1)
    expect(result.items[0]?.title).toContain('芯片')
  })
})

describe('cleanHotUrl', () => {
  it('drops tracking parameters from toutiao trending links', () => {
    expect(cleanHotUrl('https://www.toutiao.com/trending/1/?log_pb=xx&topic_id=1')).toBe(
      'https://www.toutiao.com/trending/1/'
    )
  })

  it('keeps other links but removes tracking parameters', () => {
    expect(cleanHotUrl('https://example.com/a?keep=1&log_pb=xx&rank=2')).toBe(
      'https://example.com/a?keep=1'
    )
  })
})

describe('fetch_hot tool', () => {
  const tool = TOOLS.find((entry) => entry.name === 'fetch_hot')

  it('tells the model not to retry when the keyword is not on the board', async () => {
    const outcome = await tool!.execute(
      { keyword: '科技', limit: 10 },
      {
        hot: {
          fetch: async () => ({ items: [], warnings: ['keyword_not_in_hot_board'] })
        }
      } as unknown as ToolContext
    )

    expect(outcome.summary).toContain('没有与「科技」相关')
    expect(outcome.summary).toContain('不要换关键词')
    expect(outcome.summary).not.toContain('找到 0 条')
    expect(outcome.blocks[0]?.type).toBe('hot_list')
  })

  it('reports the matched count when the keyword hits', async () => {
    const outcome = await tool!.execute(
      { keyword: '芯片', limit: 10 },
      {
        hot: {
          fetch: async () => ({ items: [items[0]!], warnings: [] })
        }
      } as unknown as ToolContext
    )

    expect(outcome.summary).toBe('找到 1 条与「芯片」相关的热搜')
  })
})
describe('bilibili hot words', () => {
  it('maps the hot word list', () => {
    const parsed = parseBilibiliItems({
      list: [
        { show_name: '某科技发布会', heat_score: 12000 },
        { keyword: '备用字段', heat_score: 8000 }
      ]
    })

    expect(parsed).toHaveLength(2)
    expect(parsed[0]?.source).toBe('B站热搜')
    expect(parsed[0]?.summary).toBe('热度 1.2 万')
    expect(parsed[0]?.url).toContain('search.bilibili.com')
  })

  it('ignores entries without a title', () => {
    expect(parseBilibiliItems({ list: [{}] })).toEqual([])
  })
})

describe('merge helpers', () => {
  it('alternates sources so the first one does not take every slot', () => {
    const merged = interleave([[items[0]!], [items[1]!]])

    expect(merged.map((entry) => entry.title)).toEqual(['某芯片发布', '中俄元首会晤'])
  })

  it('drops duplicate titles across sources', () => {
    expect(dedupeByTitle([items[0]!, { ...items[0]! }])).toHaveLength(1)
  })
})
function fakeLlm(reply: string, hasApiKey = true): LlmClient {
  return { hasApiKey: () => hasApiKey, complete: async () => reply } as unknown as LlmClient
}

describe('semanticFilter', () => {
  it('picks items by meaning even when the title has no keyword', async () => {
    const picked = await semanticFilter(
      [item('某芯片发布会', '', 'https://a'), item('中俄元首会晤', '', 'https://b')],
      '科技',
      fakeLlm('{"matches":[0]}')
    )

    expect(picked).toHaveLength(1)
    expect(picked?.[0]?.title).toContain('芯片')
  })

  it('drops out-of-range indexes', async () => {
    const picked = await semanticFilter([items[0]!], '科技', fakeLlm('{"matches":[0,9]}'))

    expect(picked).toHaveLength(1)
  })

  it('returns null when the model has no key', async () => {
    expect(await semanticFilter([items[0]!], '科技', fakeLlm('', false))).toBeNull()
  })
})

describe('fetch_hot semantic path', () => {
  const tool = TOOLS.find((entry) => entry.name === 'fetch_hot')

  it('falls back to content matching when the keyword is absent', async () => {
    const outcome = await tool!.execute(
      { keyword: '科技', limit: 10 },
      {
        hot: {
          fetch: async () => ({
            items: [
              item('某芯片发布会', '', 'https://a'),
              item('中俄元首会晤', '', 'https://b')
            ],
            warnings: []
          })
        },
        llm: fakeLlm('{"matches":[0]}')
      } as unknown as ToolContext
    )

    expect(outcome.summary).toContain('按内容判断')

    const block = outcome.blocks[0] as unknown as {
      payload: { items: unknown[]; warnings: string[] }
    }
    expect(block.payload.items).toHaveLength(1)
    expect(block.payload.warnings).toContain('semantic_match')
  })

  it('reports a miss when neither literal nor semantic matching finds anything', async () => {
    const outcome = await tool!.execute(
      { keyword: '科技', limit: 10 },
      {
        hot: {
          fetch: async () => ({
            items: [item('中俄元首会晤', '', 'https://b')],
            warnings: []
          })
        },
        llm: fakeLlm('{"matches":[]}')
      } as unknown as ToolContext
    )

    expect(outcome.summary).toContain('没有与「科技」相关')
  })
})