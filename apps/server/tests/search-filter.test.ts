import { describe, expect, it } from 'vitest'
import { filterRelevantHits } from '../src/services/diagnosis/search-providers/html-engines.js'
import type { SearchHit } from '../src/services/diagnosis/search.js'

function hit(url: string, title: string, snippet = ''): SearchHit {
  return {
    title,
    url,
    snippet,
    sourceName: new URL(url).hostname,
    sourceTier: 'other',
    publishedAt: null
  }
}

describe('filterRelevantHits', () => {
  it('drops dictionary and color-chart pages', () => {
    const hits = [
      hit('https://baike.baidu.com/item/%E8%93%9D', '蓝（汉语文字）'),
      hit('https://www.zdic.net/hans/%E8%97%8D', '藍的意思'),
      hit('https://ysdaima.com/color', '蓝色色值表')
    ]

    expect(filterRelevantHits(hits, '蓝桥杯 教育部 白名单')).toEqual([])
  })

  it('keeps pages that share a Chinese bigram with the query', () => {
    const hits = [
      hit('https://ict.gdipu.edu.cn/a', '蓝桥杯被列入2022—2025学年竞赛名单'),
      hit('https://example.com/b', '完全无关的页面')
    ]

    const kept = filterRelevantHits(hits, '蓝桥杯 教育部 白名单')

    expect(kept).toHaveLength(1)
    expect(kept[0]?.url).toBe('https://ict.gdipu.edu.cn/a')
  })

  it('enforces site rules when the query carries them', () => {
    const hits = [
      hit('https://www.moe.gov.cn/a', '教育部公布竞赛名单'),
      hit('https://news.example.com/b', '教育部公布竞赛名单')
    ]

    const kept = filterRelevantHits(hits, '蓝桥杯 白名单 site:moe.gov.cn')

    expect(kept).toHaveLength(1)
    expect(kept[0]?.url).toBe('https://www.moe.gov.cn/a')
  })

  it('keeps every non-dictionary hit when the query has no Chinese bigram', () => {
    const hits = [hit('https://example.com/a', 'some page')]

    expect(filterRelevantHits(hits, 'lanqiao cup')).toHaveLength(1)
  })

  it('keeps English official hits when mixed Chinese+English query shares the Latin term', () => {
    const hits = [
      hit('https://github.com/MiniMax-AI/MiniMax-M4', 'MiniMax-M4 Open-Weight MoE Release'),
      hit('https://example.com/unrelated', 'Cooking recipes 2026')
    ]

    const kept = filterRelevantHits(hits, 'MiniMax-M4 开源 模型 发布')
    expect(kept).toHaveLength(1)
    expect(kept[0]?.url).toBe('https://github.com/MiniMax-AI/MiniMax-M4')
  })
})