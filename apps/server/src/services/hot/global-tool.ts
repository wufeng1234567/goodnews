import { z } from 'zod'
import type { UiBlock } from '../../agent/events.js'
import type { GlobalHotService } from './global-service.js'

export const globalHotToolSchema = z.object({
  category: z.enum(['all', 'ai', 'tech', 'politics']).default('all'),
  keyword: z.string().max(100).optional(),
  includeX: z.boolean().default(true),
  refresh: z.boolean().default(false),
  limit: z.number().int().min(1).max(20).default(8)
})

const STALE_MS = 30 * 60_000

const CATEGORY_TEXT: Record<'all' | 'ai' | 'tech' | 'politics', string> = {
  all: '外网热点',
  ai: 'AI 大模型外网热点',
  tech: '科技外网热点',
  politics: '国际时政热点'
}

export async function executeGlobalHotTool(
  args: unknown,
  service: GlobalHotService,
  signal?: AbortSignal
): Promise<{ ok: boolean; summary: string; blocks: UiBlock[] }> {
  const input = globalHotToolSchema.parse(args ?? {})
  const warnings: string[] = []

  if (input.refresh || service.isStale(STALE_MS)) {
    const refreshed = await service.refresh({
      category: input.category,
      includeX: input.includeX,
      useLlm: true,
      limit: Math.max(input.limit, 20),
      ...(signal ? { signal } : {})
    })
    warnings.push(...refreshed.warnings)
    if (refreshed.stats.xStatus === 'needs_human') {
      warnings.push('X 需要前往设置页完成人工验证')
    }
  }

  const list = service.listItems({
    category: input.category,
    ...(input.keyword ? { q: input.keyword } : {}),
    status: 'kept',
    sort: 'score',
    limit: input.limit
  })

  const label = CATEGORY_TEXT[input.category]
  const summary =
    list.items.length > 0
      ? `已整理 ${list.items.length} 条${label}${input.keyword ? `（关键词：${input.keyword}）` : ''}`
      : `当前未筛出符合「${input.keyword ?? label}」的近期外网热点`

  if (warnings.length > 0) warnings.push('global_source_partial')

  return {
    ok: true,
    summary,
    blocks: [
      {
        type: 'hot_list',
        version: 1,
        payload: {
          scope: 'global',
          category: input.category,
          keyword: input.keyword ?? '',
          items: list.items,
          warnings: [...new Set(warnings)]
        },
        actions: []
      }
    ]
  }
}
