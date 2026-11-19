import type { Stage } from './types.js'

/** 阶段 1：输入归一化。文本 trim、图片链接补齐、冻结本次分析时间。 */
export const normalizeStage: Stage = {
  name: 'normalize',
  async run(ctx) {
    ctx.text = ctx.raw.text.trim()
    ctx.imageUrls = ctx.raw.imageUrls ?? []
    ctx.now = new Date()
    ctx.createdAt = ctx.now.toISOString()

    const warnings: string[] = []
    if (ctx.text.length === 0) warnings.push('输入文本为空')

    return { status: 'ok', warnings }
  }
}