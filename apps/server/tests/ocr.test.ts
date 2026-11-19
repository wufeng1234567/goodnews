import { describe, expect, it } from 'vitest'
import { cleanOcrText, parseOcrOutput, recognizeImage } from '../src/services/ocr/service.js'

describe('cleanOcrText', () => {
  it('joins Chinese characters split by OCR spaces', () => {
    expect(cleanOcrText('观 点 8 条 ． 来 源 8 条')).toBe('观点 8 条．来源 8 条')
  })

  it('keeps spaces between latin words', () => {
    expect(cleanOcrText('Lanqiao   Cup 2026')).toBe('Lanqiao Cup 2026')
  })

  it('drops empty lines and trims each line', () => {
    expect(cleanOcrText('\n  第一行  \n\n 第二行 \n')).toBe('第一行\n第二行')
  })
})

describe('parseOcrOutput', () => {
  it('returns an empty string when the marker is missing', () => {
    expect(parseOcrOutput('NO_ENGINE')).toBe('')
  })

  it('extracts text after the marker', () => {
    expect(parseOcrOutput('---TEXT---\n蓝 桥 杯 官 网\n')).toBe('蓝桥杯官网')
  })
})

describe('recognizeImage', () => {
  it('returns an empty string for a missing file', async () => {
    await expect(
      recognizeImage('definitely-not-here.png', { dataDir: 'data-test-ocr' })
    ).resolves.toBe('')
  })
})