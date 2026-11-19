import { extname } from 'node:path'
import mammoth from 'mammoth'
import { PDFParse } from 'pdf-parse'

export type DocumentKind = 'markdown' | 'text' | 'docx' | 'pdf'

export type ParsedDocument = {
  kind: DocumentKind
  text: string
  images: Array<{ mime: string; data: Buffer }>
  pages?: number
}

const TEXT_LIMIT = 20_000

function decodeText(buffer: Buffer): string {
  return buffer.toString('utf8').replace(/\r\n/g, '\n').trim().slice(0, TEXT_LIMIT)
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

async function parseDocx(buffer: Buffer): Promise<ParsedDocument> {
  const images: Array<{ mime: string; data: Buffer }> = []

  const result = await mammoth.convertToHtml(
    { buffer },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        const base64 = await image.read('base64')
        images.push({ mime: image.contentType, data: Buffer.from(base64, 'base64') })
        return { src: `data:${image.contentType};base64,${base64}` }
      })
    }
  )

  return {
    kind: 'docx',
    text: stripHtml(result.value).slice(0, TEXT_LIMIT),
    images
  }
}

async function parsePdf(buffer: Buffer): Promise<ParsedDocument> {
  const parser = new PDFParse({ data: buffer })
  try {
    const result = await parser.getText()
    return {
      kind: 'pdf',
      text: result.text.replace(/\s+/g, ' ').trim().slice(0, TEXT_LIMIT),
      images: [],
      pages: result.total
    }
  } finally {
    await parser.destroy()
  }
}

/** 按扩展名/MIME 解析文档，返回纯文本与内嵌图片。 */
export async function parseDocument(
  buffer: Buffer,
  filename: string,
  mime: string
): Promise<ParsedDocument> {
  const ext = extname(filename).toLowerCase()

  if (ext === '.md' || ext === '.markdown' || mime === 'text/markdown') {
    return { kind: 'markdown', text: decodeText(buffer), images: [] }
  }
  if (ext === '.txt' || mime === 'text/plain') {
    return { kind: 'text', text: decodeText(buffer), images: [] }
  }
  if (ext === '.docx') {
    return parseDocx(buffer)
  }
  if (ext === '.pdf') {
    return parsePdf(buffer)
  }

  throw new Error(`不支持的文档类型：${ext || mime}`)
}