import { randomUUID } from 'node:crypto'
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
    return {
      id: row.id,
      type: row.type,
      status: row.status,
      progress: row.progress,
      total: row.total,
      error: row.error,
      cursor: JSON.parse(row.cursor_json) as Record<string, unknown>,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  cancel(id: string): boolean {
    const controller = this.active.get(id)
    controller?.abort()

    const row = this.get(id)
    if (!row) return false
    if (row.status === 'completed' || row.status === 'failed') return false

    this.update(id, { status: 'cancelled', error: '用户取消' })
    return true
  }

  resume(id: string): boolean {
    const job = this.get(id)
    if (!job) return false
    if (!['cancelled', 'failed', 'interrupted', 'completed'].includes(job.status)) return false

    const stored = job.cursor as {
      url?: string
      maxComments?: number
      includeReplies?: boolean
      cursor?: string | null
    }
    if (!stored.url || typeof stored.cursor !== 'string' || stored.cursor.length === 0) {
      return false
    }

    this.update(id, { status: 'queued', error: null })
    queueMicrotask(() => {
      void this.run(id, {
        url: stored.url as string,
        maxComments: stored.maxComments ?? 20,
        includeReplies: stored.includeReplies ?? true,
        cursor: stored.cursor as string
      })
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
    const controller = new AbortController()
    this.active.set(id, controller)
    this.update(id, { status: 'running', progress: 5 })

    try {
      const result = await this.comments.fetchPreview(
        input,
        controller.signal,
        (fetched, nextCursor) => {
          const reference = Math.min(Math.max(input.maxComments, 1), 2_000)
          this.update(id, {
            progress: Math.min(95, Math.max(5, Math.round((fetched / reference) * 90))),
            total: fetched,
            cursor: { ...input, cursor: nextCursor }
          })
        },
        { timeoutMs: 0 }
      )
      this.update(id, {
        status: 'completed',
        progress: 100,
        total: result.totalFetched,
        cursor: {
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
          warnings: result.warnings
        },
        error: null
      })
    } catch (error) {
      if (controller.signal.aborted) {
        this.update(id, { status: 'cancelled', error: '用户取消' })
      } else {
        const code = (error as { code?: string }).code
        this.update(id, {
          status: 'failed',
          error: `${code ? `${code}: ` : ''}${error instanceof Error ? error.message : '未知错误'}`
        })
      }
    } finally {
      this.active.delete(id)
    }
  }
}
