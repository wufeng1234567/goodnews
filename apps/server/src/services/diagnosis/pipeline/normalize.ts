import { loadImageParts } from '../../../agent/image-parts.js'
import type { Stage } from './types.js'

const META_LINE_RE = /^(?:作者|来源|发布时间|发布日期|时间|链接|原文链接|分类|标签)\s*[：:]\s*.+$/gm
const URL_RE = /https?:\/\/[^\s"'<>）)]+/gi
const MAX_REFERENCE_URLS = 2

export function extractReferenceUrls(text: string): string[] {
  const seen = new Set<string>()
  for (const raw of text.match(URL_RE) ?? []) {
    const cleaned = raw.replace(/[.,;!?，。；！？]+$/, '')
    if (!seen.has(cleaned)) seen.add(cleaned)
    if (seen.size >= MAX_REFERENCE_URLS) break
  }
  return [...seen]
}

export function stripMetadataLines(text: string): string {
  const withoutMeta = text
    .replace(META_LINE_RE, ' ')
    .replace(URL_RE, ' ')
    .replace(/^(?:标题|核心内容|中文摘要|摘要|速览)\s*[：:]\s*/gm, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return withoutMeta.length >= 4 ? withoutMeta : text.replace(URL_RE, ' ').trim() || text.trim()
}

const OCR_PROMPT =
  '请准确提取图中全部关键文字、数据、截图来源与人物/机构声明，按简洁中文要点列出（不超过 300 字），不要臆测未出现的文字。'

/** 阶段 1：输入归一化。提取参考链接、必要时识别附图文字并剥离搬运元数据，冻结本次分析时间。 */
export const normalizeStage: Stage = {
  name: 'normalize',
  async run(ctx, deps) {
    ctx.text = ctx.raw.text.trim()
    const warnings: string[] = []
    const imageIds = ctx.raw.imageIds ?? []

    if (imageIds.length > 0 && ctx.text.length < 40 && deps?.dataDir) {
      try {
        const visionOk = await deps.llm?.supportsVision?.()
        if (visionOk) {
          const parts = loadImageParts(deps.dataDir, imageIds)
          if (parts.length > 0) {
            const extracted = (
              await deps.llm.complete([
                { role: 'user', content: [{ type: 'text', text: OCR_PROMPT }, ...parts] }
              ])
            ).trim()
            if (extracted) {
              ctx.text = ctx.text
                ? `${ctx.text}\n\n[附图识别]\n${extracted}`
                : `[附图识别]\n${extracted}`
            }
          }
        }
      } catch {
        warnings.push('附图视觉识别失败，已仅按输入文本核查')
      }
    }

    ctx.referenceUrls = extractReferenceUrls(ctx.text)
    ctx.cleanText = stripMetadataLines(ctx.text)
    ctx.imageUrls = ctx.raw.imageUrls ?? []
    ctx.now = new Date()
    ctx.createdAt = ctx.now.toISOString()

    if (ctx.text.length === 0) warnings.push('输入文本为空')

    return { status: 'ok', warnings }
  }
}
