import { z } from 'zod'
import type { KeywordSearchChannel } from '@goodnews/contracts'
import type { UiBlock } from '../../agent/events.js'
import type { KeywordSearchService } from './service.js'

export const keywordSearchToolSchema = z.object({
  query: z.string().min(1).max(200),
  scope: z.enum(['all', 'overseas', 'domestic']).default('all'),
  timeRange: z.enum(['24h', '7d', '30d', '90d', 'all']).default('30d'),
  focusPreset: z.enum(['auto', 'deals', 'pitfalls', 'alternatives', 'tech_updates']).optional(),
  includeX: z.boolean().default(true),
  xSort: z.enum(['top', 'live']).default('top')
})

export async function executeKeywordSearchTool(
  args: unknown,
  service: KeywordSearchService,
  onProgress?: (message: string) => void,
  signal?: AbortSignal
): Promise<{ ok: boolean; summary: string; blocks: UiBlock[] }> {
  const input = keywordSearchToolSchema.parse(args ?? {})
  const channels: KeywordSearchChannel[] = input.includeX
    ? ['x', 'domestic_news', 'zh_guides', 'github', 'hn']
    : ['domestic_news', 'zh_guides', 'github', 'hn']

  const report = await service.search(
    {
      query: input.query,
      scope: input.scope,
      timeRange: input.timeRange,
      ...(input.focusPreset ? { focusPreset: input.focusPreset } : {}),
      channels,
      xSort: input.xSort,
      useLlm: true,
      ...(signal ? { signal } : {})
    },
    (event) => {
      if (!onProgress) return
      if (event.type === 'stage') onProgress(event.message)
      else if (event.type === 'channel_done') {
        onProgress(`${event.stat.label}：${event.stat.count} 条`)
      }
    }
  )

  const summary =
    report.methods.length > 0
      ? `${report.summary}（提炼出 ${report.methods.length} 条可实操方法/要点，来源 ${report.items.length} 条）`
      : report.summary

  return {
    ok: true,
    summary,
    blocks: [
      {
        type: 'search_report',
        version: 1,
        payload: { report },
        actions: []
      }
    ]
  }
}
