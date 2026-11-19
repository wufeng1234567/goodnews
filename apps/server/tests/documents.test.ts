import { describe, expect, it } from 'vitest'
import { parseDocument } from '../src/services/documents/service.js'

describe('document parsing', () => {
  it('parses markdown as plain text', async () => {
    const parsed = await parseDocument(Buffer.from('# 标题\n\n正文内容'), 'note.md', 'text/markdown')

    expect(parsed.kind).toBe('markdown')
    expect(parsed.text).toContain('标题')
    expect(parsed.text).toContain('正文内容')
    expect(parsed.images).toHaveLength(0)
  })

  it('parses txt and normalizes line endings', async () => {
    const parsed = await parseDocument(Buffer.from('第一行\r\n第二行'), 'a.txt', 'text/plain')

    expect(parsed.kind).toBe('text')
    expect(parsed.text).toBe('第一行\n第二行')
  })

  it('truncates very long text', async () => {
    const parsed = await parseDocument(Buffer.from('字'.repeat(30_000)), 'big.txt', 'text/plain')

    expect(parsed.text.length).toBeLessThanOrEqual(20_000)
  })

  it('rejects unsupported extensions', async () => {
    await expect(parseDocument(Buffer.from('x'), 'a.exe', 'application/octet-stream')).rejects.toThrow(
      /不支持的文档类型/
    )
  })
})