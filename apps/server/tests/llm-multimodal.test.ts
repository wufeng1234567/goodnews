import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { toApiMessages } from '../src/services/llm/client.js'
import { loadImageParts } from '../src/agent/image-parts.js'

const dirs: string[] = []

function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'goodnews-image-'))
  mkdirSync(join(dir, 'uploads'), { recursive: true })
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('toApiMessages', () => {
  it('keeps plain string content', () => {
    expect(toApiMessages([{ role: 'user', content: '你好' }])).toEqual([
      { role: 'user', content: '你好' }
    ])
  })

  it('maps multimodal content to OpenAI image_url parts', () => {
    const messages = toApiMessages([
      {
        role: 'user',
        content: [
          { type: 'text', text: '看图' },
          { type: 'image_url', imageUrl: 'data:image/png;base64,AAAA' }
        ]
      }
    ])

    expect(messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: '看图' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }
        ]
      }
    ])
  })

  it('keeps tool calls on assistant messages', () => {
    const messages = toApiMessages([
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'c1', name: 'fetch_wiki', arguments: '{}' }]
      }
    ])

    expect(messages[0]).toMatchObject({
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'fetch_wiki' } }]
    })
  })
})

describe('loadImageParts', () => {
  const id = '11111111-1111-4111-8111-111111111111'

  it('returns nothing without a data dir', () => {
    expect(loadImageParts(undefined, [id])).toEqual([])
  })

  it('skips ids that are not upload ids', () => {
    expect(loadImageParts(tempDataDir(), ['../../etc/passwd'])).toEqual([])
  })

  it('reads an uploaded image as a data URL', () => {
    const dataDir = tempDataDir()
    writeFileSync(join(dataDir, 'uploads', `${id}.png`), Buffer.from('fake-png'))

    const parts = loadImageParts(dataDir, [id])

    expect(parts).toHaveLength(1)
    expect(parts[0]).toEqual({
      type: 'image_url',
      imageUrl: 'data:image/png;base64,ZmFrZS1wbmc='
    })
  })
})