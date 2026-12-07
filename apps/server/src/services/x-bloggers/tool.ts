import { z } from 'zod'
import type {
  XBloggerCaptureResult,
  XBloggerDigestView,
  XBloggerStreamEvent
} from '@goodnews/contracts'
import type { UiBlock } from '../../agent/events.js'
import type { XBloggerService } from './service.js'

export const xBloggersToolSchema = z.object({
  mode: z.enum(['tracked', 'following']).default('tracked'),
  timeRange: z.enum(['24h', '7d', '30d', '90d']).default('7d'),
  digestPreset: z.enum(['auto', 'deals', 'releases', 'pitfalls']).default('auto'),
  refresh: z.boolean().default(false),
  keyword: z.string().trim().max(100).optional()
})

/** 在对话中调用重点关注博主或个人关注流抓取与结构化要点汇总。 */
export async function executeXBloggersTool(
  args: unknown,
  service: XBloggerService,
  onProgress?: (message: string) => void,
  signal?: AbortSignal
): Promise<{ ok: boolean; summary: string; blocks: UiBlock[] }> {
  const input = xBloggersToolSchema.parse(args ?? {})
  const keyword = input.keyword || undefined

  const stored = service.listPosts({
    mode: input.mode,
    timeRange: input.timeRange,
    ...(keyword ? { q: keyword } : {}),
    limit: 80
  })

  const onProgressEvent = (event: XBloggerStreamEvent): void => {
    if (!onProgress) return
    if (event.type === 'stage') {
      onProgress(event.detail ? `${event.label}（${event.detail}）` : event.label)
    } else if (event.type === 'batch_start') {
      onProgress(`正在抓取 ${event.label}…`)
    } else if (event.type === 'batch_done' && event.status === 'ok') {
      onProgress(`${event.label}：获取 ${event.count} 条`)
    }
  }

  let captureResult: XBloggerCaptureResult | null = null
  let fallbackNote: string | null = null

  if (input.refresh || (stored.length < 3 && !keyword)) {
    try {
      captureResult = await service.capture(
        {
          mode: input.mode,
          timeRange: input.timeRange,
          digestPreset: input.digestPreset,
          useLlm: true,
          ...(signal ? { signal } : {})
        },
        onProgressEvent
      )
    } catch (error) {
      // 有本地缓存时降级汇总，避免因未登录 X 账号或临时风控阻断对话
      if (signal?.aborted || stored.length === 0) throw error
      fallbackNote = error instanceof Error ? error.message : '实时抓取失败'
    }
  }

  let digest: XBloggerDigestView | null = captureResult?.digest ?? null
  if (!digest) {
    const storedRes = await service.summarizeStored({
      mode: input.mode,
      timeRange: input.timeRange,
      digestPreset: input.digestPreset,
      ...(signal ? { signal } : {})
    })
    digest = storedRes.digest
  }

  const posts = (
    keyword || !captureResult
      ? service.listPosts({
          mode: input.mode,
          timeRange: input.timeRange,
          ...(keyword ? { q: keyword } : {}),
          limit: 12
        })
      : captureResult.posts
  ).slice(0, 8)

  const summary = fallbackNote
    ? `${digest.summary}（实时抓取未完成，已基于本地缓存推文汇总：${fallbackNote}）`
    : digest.summary

  return {
    ok: true,
    summary,
    blocks: [
      {
        type: 'blogger_digest',
        version: 1,
        payload: { digest, posts },
        actions: []
      }
    ]
  }
}
