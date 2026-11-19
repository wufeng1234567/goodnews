import { describe, expect, it } from 'vitest'
import {
  PROMPT_IDS,
  PROMPTS,
  fillTemplate,
  getPrompt,
  renderPrompt
} from '../src/services/llm/prompts/index.js'

/** 汉字 + 全角标点：任何一个出现都说明提示词正文混入了中文。 */
const CJK = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/

describe('prompt registry', () => {
  it('registers a spec for every prompt id', () => {
    for (const id of PROMPT_IDS) {
      expect(PROMPTS[id].id).toBe(id)
    }
  })

  it('keeps every prompt body in English', () => {
    for (const id of PROMPT_IDS) {
      const match = CJK.exec(PROMPTS[id].body)
      expect(match?.[0] ?? null, `${id} 含有非英文字符：${match?.[0] ?? ''}`).toBeNull()
    }
  })

  it('declares version and formatting metadata', () => {
    for (const id of PROMPT_IDS) {
      const spec = PROMPTS[id]
      expect(spec.version).toMatch(/^v\d+$/)
      expect(spec.role).toBe('system')
      expect(spec.temperature).toBeGreaterThanOrEqual(0)
      expect(spec.temperature).toBeLessThanOrEqual(1)
    }
  })

  it('tells the model to answer in the language of the user question', () => {
    for (const id of PROMPT_IDS) {
      const body = PROMPTS[id].body
      expect(body).toContain('## LANGUAGE RULE (highest priority)')
      expect(body).toContain("Detect the language of the user's latest message")
      expect(body).toContain('A Chinese question gets a Chinese answer')
    }
  })

  it('requires JSON-only output for structured prompts', () => {
    for (const id of PROMPT_IDS) {
      if (PROMPTS[id].outputFormat !== 'json') continue
      expect(PROMPTS[id].body).toMatch(/Output (a )?JSON/)
    }
  })

  it('fills template variables and fails on missing ones', () => {
    expect(fillTemplate('a {{x}} b', { x: '1' })).toBe('a 1 b')
    expect(fillTemplate('no placeholders')).toBe('no placeholders')
    expect(() => fillTemplate('a {{missing}} b')).toThrow(/missing/)
  })

  it('renders deterministic prompt text', () => {
    for (const id of PROMPT_IDS) {
      expect(renderPrompt(id)).toMatchSnapshot()
    }
  })

  it('rejects unknown prompt ids at runtime', () => {
    expect(() => getPrompt('unknown.prompt' as never)).toThrow(/Unknown prompt id/)
  })
})