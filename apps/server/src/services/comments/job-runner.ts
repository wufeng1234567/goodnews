import { randomUUID } from 'node:crypto'
import type { BrowserStageEvent } from '../../collectors/browser-human-gate.js'
import type { Db } from '../../infra/db/connection.js'
import type { CommentService, FetchPreviewInput } from './service.js'

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

export type JobView = {
  id: string
  type: string
  status: JobStatus
  progress: number
  total: number
  error: string | null
  cursor: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

type JobRow = {
  id: string
  type: string
  status: JobStatus
  progress: number
  total: number
  error: string | null
  cursor_json: string
  created_at: string
  updated_at: string
}

export class JobRunner {
  private readonly active = new Map<string, AbortController>()

  constructor(
    private readonly db: Db,
    private readonly comments: CommentService
  ) {}

  create(input: FetchPreviewInput): string {
    const id = randomUUID()
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO jobs (id, type, status, progress, cursor_json, total, created_at, updated_at)
         VALUES (?, 'comments', 'queued', 0, ?, 0, ?, ?)`
      )
      .run(id, JSON.stringify(input), now, now)

    queueMicrotask(() => {
      void this.run(id, input)
    })
    return id
  }

  get(id: string): JobView | null {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined
    if (!row) return null
    let cursor: Record<string, unknown> = {}
    try {
      const parsed: unknown = JSON.parse(row.cursor_json)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        cursor = parsed as Record<string, unknown>
      }
    } catch {
      cursor = {}
    }
    return {
      id: row.id,
      type: row.type,
      status: row.status,
      progress: row.progress,
      total: row.total,
      error: row.error,
      cursor,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  cancel(id: string): boolean {
    const controller = this.active.get(id)
    controller?.abort()

    const row = this.get(id)
    if (!row) return false
    if (row.status === 'completed' || row.status === 'failed' || row.status === 'cancelled') return false

    this.update(id, { status: 'cancelled', error: '用户取消' })
    return true
  }

  resume(id: string): boolean {
    const job = this.get(id)
    if (!job) return false
    if (!['cancelled', 'failed', 'interrupted', 'completed'].includes(job.status)) return false

    const stored = job.cursor as Partial<FetchPreviewInput> & { cursor?: string | null }
    if (!stored.url || typeof stored.cursor !== 'string' || stored.cursor.length === 0) {
      return false
    }

    const nextInput: FetchPreviewInput = {
      url: stored.url,
      maxComments: stored.maxComments ?? 20,
      includeReplies: stored.includeReplies ?? true,
      cursor: stored.cursor,
      ...(stored.xhsMode ? { xhsMode: stored.xhsMode } : {}),
      ...(stored.ecomMode ? { ecomMode: stored.ecomMode } : {}),
      ...(stored.reviewFilter ? { reviewFilter: stored.reviewFilter } : {}),
      ...(stored.sortMode ? { sortMode: stored.sortMode } : {}),
      ...(stored.maxParentPages !== undefined ? { maxParentPages: stored.maxParentPages } : {}),
      ...(stored.maxReplyRoots !== undefined ? { maxReplyRoots: stored.maxReplyRoots } : {}),
      ...(stored.maxReplyPagesPerRoot !== undefined
        ? { maxReplyPagesPerRoot: stored.maxReplyPagesPerRoot }
        : {}),
      ...(stored.maxTotalRequests !== undefined ? { maxTotalRequests: stored.maxTotalRequests } : {}),
      ...(stored.interactive !== undefined ? { interactive: stored.interactive } : {}),
      ...(stored.accountId ? { accountId: stored.accountId } : {})
    }

    this.update(id, { status: 'queued', error: null })
    queueMicrotask(() => {
      void this.run(id, nextInput)
    })
    return true
  }

  private update(
    id: string,
    patch: {
      status?: JobStatus
      progress?: number
      total?: number
      error?: string | null
      cursor?: Record<string, unknown>
    }
  ): void {
    const current = this.get(id)
    if (!current) return
    this.db
      .prepare(
        `UPDATE jobs SET status = ?, progress = ?, total = ?, error = ?, cursor_json = ?, updated_at = ?, finished_at = ?
         WHERE id = ?`
      )
      .run(
        patch.status ?? current.status,
        patch.progress ?? current.progress,
        patch.total ?? current.total,
        patch.error === undefined ? current.error : patch.error,
        JSON.stringify(patch.cursor ?? current.cursor),
        new Date().toISOString(),
        patch.status === 'completed' || patch.status === 'failed' || patch.status === 'cancelled'
          ? new Date().toISOString()
          : null,
        id
      )
  }

  private async run(id: string, input: FetchPreviewInput): Promise<void> {
    const initial = this.get(id)
    if (!initial || initial.status === 'cancelled') return

    const controller = new AbortController()
    this.active.set(id, controller)
    let liveCursor: Record<string, unknown> = { ...input, needsHuman: false }
    this.update(id, { status: 'running', progress: 5, cursor: liveCursor })

    try {
      const result = await this.comments.fetchPreview(
        input,
        controller.signal,
        (fetched, nextCursor) => {
          if (controller.signal.aborted || this.get(id)?.status === 'cancelled') return
          const reference = Math.min(Math.max(input.maxComments, 1), 2_000)
          const nextObj: Record<string, unknown> = {
            ...liveCursor,
            cursor: nextCursor,
            needsHuman: false
          }
          delete nextObj.humanReason
          liveCursor = nextObj
          this.update(id, {
            progress: Math.min(95, Math.max(5, Math.round((fetched / reference) * 90))),
            total: fetched,
            cursor: liveCursor
          })
        },
        {
          timeoutMs: 0,
          onStatus: (event: BrowserStageEvent) => {
            if (controller.signal.aborted || this.get(id)?.status === 'cancelled') return
            const nextObj: Record<string, unknown> = {
              ...liveCursor,
              statusMessage: event.message,
              needsHuman: Boolean(event.needsHuman),
              ...(event.needsHuman && event.humanReason ? { humanReason: event.humanReason } : {})
            }
            if (!event.needsHuman) delete nextObj.humanReason
            liveCursor = nextObj
            this.update(id, { cursor: liveCursor })
          }
        }
      )
      if (controller.signal.aborted || this.get(id)?.status === 'cancelled') {
        const stoppedCursor: Record<string, unknown> = { ...liveCursor, needsHuman: false }
        delete stoppedCursor.humanReason
        this.update(id, { status: 'cancelled', error: '用户取消', cursor: stoppedCursor })
        return
      }
      const doneCursor: Record<string, unknown> = {
        ...liveCursor,
        ...input,
        cursor: result.nextCursor,
        contentId: result.localContentId,
        content: {
          platform: result.content.platform,
          contentId: result.content.contentId,
          url: result.content.url,
          title: result.content.title,
          author: result.content.author,
          publishedAt: result.content.publishedAt
        },
        warnings: result.warnings,
        statusMessage: '采集完成',
        needsHuman: false
      }
      delete doneCursor.humanReason
      this.update(id, {
        status: 'completed',
        progress: 100,
        total: result.totalFetched,
        cursor: doneCursor,
        error: null
      })
    } catch (error) {
      const failCursor: Record<string, unknown> = { ...liveCursor, needsHuman: false }
      delete failCursor.humanReason
      if (controller.signal.aborted) {
        this.update(id, { status: 'cancelled', error: '用户取消', cursor: failCursor })
      } else {
        const code = (error as { code?: string }).code
        this.update(id, {
          status: 'failed',
          error: `${code ? `${code}: ` : ''}${error instanceof Error ? error.message : '未知错误'}`,
          cursor: failCursor
        })
      }
    } finally {
      this.active.delete(id)
    }
  }
}
