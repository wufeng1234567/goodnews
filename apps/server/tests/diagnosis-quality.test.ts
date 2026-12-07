import { describe, expect, it } from 'vitest'
import type { DiagnosisEntityProfile } from '@goodnews/contracts'
import { domainsForTopic } from '../src/services/diagnosis/domains.js'
import { extractReferenceUrls, stripMetadataLines } from '../src/services/diagnosis/pipeline/normalize.js'
import {
  buildNextSteps,
  buildUnderstanding,
  identityOf
} from '../src/services/diagnosis/points.js'
import { detectTimeHint, detectTopic } from '../src/services/diagnosis/profile.js'
import { extractExcerptFromHtml, parseBingHtml } from '../src/services/diagnosis/search.js'

describe('diagnosis quality overhaul (Phase 71)', () => {
  it('strips aggregator metadata and extracts reference URLs cleanly', () => {
    const rawInput = [
      'MiniMax-M4, an open-weight, natively multimodal Mixture-of-Experts model',
      '作者：cmrdporcupine',
      '来源：Hacker News AI',
      '发布日期：2026-12-04',
      '原文链接：https://github.com/MiniMax-AI/MiniMax-M4'
    ].join('\n')

    const clean = stripMetadataLines(rawInput)
    expect(clean).not.toContain('cmrdporcupine')
    expect(clean).not.toContain('Hacker News AI')
    expect(clean).not.toContain('https://github.com')
    expect(clean).toContain('MiniMax-M4')

    expect(extractReferenceUrls(rawInput)).toEqual(['https://github.com/MiniMax-AI/MiniMax-M4'])
    expect(detectTimeHint(rawInput)).toBe('2026-12-04')
    expect(detectTopic(clean)).toBe('tech')
  })

  it('routes tech topics to Bing ZH + Official Tech Repos + En Web + Reuters (4 domains)', () => {
    const techDomains = domainsForTopic('tech')
    expect(techDomains).toHaveLength(4)
    expect(techDomains.map((d) => d.key)).toEqual(['bing_zh', 'tech_official', 'en_web', 'reuters'])
  })

  it('classifies official tech/academic hubs as primary and personal blogs accurately', () => {
    expect(identityOf({ domain: 'en_web', url: 'https://github.com/MiniMax-AI/MiniMax-M4' })).toBe('primary')
    expect(identityOf({ domain: 'en_web', url: 'https://huggingface.co/MiniMaxAI/M4' })).toBe('primary')
    expect(identityOf({ domain: 'en_web', url: 'https://www.minimaxi.com/news/minimax-m4' })).toBe('primary')
    expect(identityOf({ domain: 'en_web', url: 'https://openai.com/index/gpt-5' })).toBe('primary')
    expect(identityOf({ domain: 'en_web', url: 'https://www.reuters.com/technology/minimax' })).toBe('wire')
    expect(
      identityOf({ domain: 'en_web', url: 'https://gipyeong-lee.github.io/2026/12/04/minimax-m4' })
    ).toBe('personal')
  })

  it('builds topic-appropriate nextSteps without suggesting www.gov.cn for tech releases', () => {
    const profile: DiagnosisEntityProfile = {
      language: 'en',
      region: 'domestic',
      questionType: 'other',
      timeHint: '2026-12-04',
      speechType: null,
      occasion: null,
      englishQuery: 'MiniMax M4 open weight',
      topic: 'tech'
    }
    const entities = [
      { id: '1', name: 'MiniMax', type: 'organization' as const },
      { id: '2', name: 'MiniMax-M4', type: 'other' as const }
    ]

    const links = buildNextSteps('MiniMax-M4 release', entities, profile)
    expect(links.some((l) => l.url.includes('github.com'))).toBe(true)
    expect(links.some((l) => l.url.includes('huggingface.co'))).toBe(true)
    expect(links.some((l) => l.url.includes('arxiv.org'))).toBe(true)
    expect(links.some((l) => l.url.includes('gov.cn'))).toBe(false)

    const understanding = buildUnderstanding(entities, { ...profile, timeHint: null })
    expect(understanding).toBe('核查对象：MiniMax、MiniMax-M4')
    expect(understanding).not.toContain('你没有指定时间')
    expect(buildUnderstanding(entities, profile)).toBe('核查对象：MiniMax、MiniMax-M4 · 时间：2026-12-04')
  })

  it('decodes Bing ck/a click-tracking URLs and numeric HTML entities', () => {
    const html = `
      <ol id="b_results">
        <li class="b_algo">
          <h2><a href="https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=a1aHR0cHM6Ly93d3cubWluaW1heC5pby9ibG9nL200&amp;ntb=1">MiniMax&#183;M4 Blog</a></h2>
          <p>Natively multimodal MoE model with 2.74T parameters.</p>
        </li>
      </ol>
    `

    const hits = parseBingHtml(html)
    expect(hits).toHaveLength(1)
    expect(hits[0]?.url).toBe('https://www.minimax.io/blog/m4')
    expect(hits[0]?.title).toBe('MiniMax·M4 Blog')
    expect(hits[0]?.sourceTier).toBe('official')
  })

  it('extracts article body specs instead of chrome/title and falls back to meta description', () => {
    const githubLikeHtml = `
      <html>
        <head><title>GitHub - MiniMax-AI/MiniMax-M4</title></head>
        <body>
          <div class="AppHeader">Sign in to GitHub MiniMax-AI/MiniMax-M4 navigation chrome</div>
          <article class="markdown-body">
            <h2>Release Status</h2>
            <p>We will release the open weights and evaluation scripts soon.</p>
            <p>We present MiniMax-M4, an open-weight, natively multimodal Mixture-of-Experts model with 2.74T total parameters and 66B active parameters per token.</p>
          </article>
        </body>
      </html>
    `
    const extracted = extractExcerptFromHtml(githubLikeHtml, ['MiniMax-M4', 'MiniMax'])
    expect(extracted?.excerpt).toContain('2.74T total parameters')
    expect(extracted?.excerpt).toContain('66B active parameters')
    expect(extracted?.excerpt).not.toContain('Sign in to GitHub')

    const spaMetaOnlyHtml = `
      <html>
        <head>
          <title>MiniMax Research</title>
          <meta name="description" content="Introducing MiniMax M4 with 2.74 trillion total parameters and a 1-million-token context window." />
        </head>
        <body><div id="root"></div></body>
      </html>
    `
    const spaExtracted = extractExcerptFromHtml(spaMetaOnlyHtml, ['MiniMax'])
    expect(spaExtracted?.excerpt).toContain('2.74 trillion total parameters')
  })
})
