import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { LlmContentPart } from '../services/llm/client.js'

export const MAX_INLINE_IMAGES = 4
const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024
const UPLOAD_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const IMAGE_EXT_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif'
}

/** 把上传图片读成 data URL；超过大小、id 非法或读不到时跳过。 */
export function loadImageParts(dataDir: string | undefined, ids: string[]): LlmContentPart[] {
  if (!dataDir || ids.length === 0) return []

  const parts: LlmContentPart[] = []
  for (const id of ids.slice(0, MAX_INLINE_IMAGES)) {
    if (!UPLOAD_ID_PATTERN.test(id)) continue

    for (const [ext, mime] of Object.entries(IMAGE_EXT_MIME)) {
      const file = join(dataDir, 'uploads', `${id}.${ext}`)
      if (!existsSync(file)) continue

      try {
        if (statSync(file).size <= MAX_INLINE_IMAGE_BYTES) {
          parts.push({
            type: 'image_url',
            imageUrl: `data:${mime};base64,${readFileSync(file).toString('base64')}`
          })
        }
      } catch {
        // 读不到就跳过
      }
      break
    }
  }

  return parts
}