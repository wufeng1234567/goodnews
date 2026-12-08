import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ExportField, ExportFilter, ExportFormat } from '@goodnews/contracts'
import type { Db } from '../../infra/db/connection.js'
import type { ContentRepository } from '../../infra/db/repositories/content-repository.js'
import { writeExportFile } from './writer.js'

export type ExportInput = {
  targetType: 'content'
  targetId: string
  format: ExportFormat
  fields?: ExportField[]
  filter?: ExportFilter
}

export type ExportView = {
  id: string
  targetType: string
  targetId: string
  format: ExportFormat
  status: string
  progress: number
  error: string | null
  createdAt: string
}

type ExportRow = {
  id: string
  target_type: string
  target_id: string
  format: ExportFormat
  file_path: string | null
  status: string
  progress: number
  error: string | null
  created_at: string
}

export class ExportService {
  constructor(
    private readonly db: Db,
    private readonly contents: ContentRepository,
    private readonly exportDir: string
  ) {
    mkdirSync(exportDir, { recursive: true })
  }

  create(input: ExportInput): string {
    const id = randomUUID()
    const now = new Date().toISOString()
    const optionsJson = JSON.stringify({
      ...(input.fields ? { fields: input.fields } : {}),
      ...(input.filter ? { filter: input.filter } : {})
    })
    this.db
      .prepare(
        `INSERT INTO exports (id, target_type, target_id, format, status, progress, cursor_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'queued', 0, ?, ?, ?)`
      )
      .run(id, input.targetType, input.targetId, input.format, optionsJson, now, now)

    queueMicrotask(() => {
      void this.run(id, input)
    })
    return id
  }

  get(id: string): ExportView | null {
    const row = this.db.prepare('SELECT * FROM exports WHERE id = ?').get(id) as
      | ExportRow
      | undefined
    if (!row) return null
    return {
      id: row.id,
      targetType: row.target_type,
      targetId: row.target_id,
      format: row.format,
      status: row.status,
      progress: row.progress,
      error: row.error,
      createdAt: row.created_at
    }
  }

  filePathOf(id: string): string | null {
    const row = this.db.prepare('SELECT file_path FROM exports WHERE id = ?').get(id) as
      | { file_path: string | null }
      | undefined
    return row?.file_path ?? null
  }

  private update(id: string, status: string, progress: number, error: string | null): void {
    this.db
      .prepare(
        'UPDATE exports SET status = ?, progress = ?, error = ?, updated_at = ? WHERE id = ?'
      )
      .run(status, progress, error, new Date().toISOString(), id)
  }

  private async run(id: string, input: ExportInput): Promise<void> {
    this.update(id, 'running', 10, null)
    try {
      const content = this.contents.getContent(input.targetId)
      if (!content) {
        throw new Error('内容不存在，无法导出')
      }

      const hasFilter =
        Boolean(input.filter?.level && input.filter.level !== 'all') ||
        Boolean(input.filter?.q?.trim()) ||
        Boolean(input.filter?.sort)

      const comments = hasFilter
        ? this.contents.queryComments(input.targetId, {
            ...input.filter,
            limit: 100_000,
            offset: 0
          }).comments
        : this.contents.listComments(input.targetId)

      const filePath = join(this.exportDir, `${id}.${input.format}`)
      await writeExportFile({
        format: input.format,
        filePath,
        content,
        comments,
        ...(input.fields ? { fields: input.fields } : {}),
        ...(input.filter ? { filter: input.filter } : {})
      })

      this.db
        .prepare(
          'UPDATE exports SET file_path = ?, status = ?, progress = ?, updated_at = ? WHERE id = ?'
        )
        .run(filePath, 'completed', 100, new Date().toISOString(), id)
    } catch (error) {
      this.update(id, 'failed', 0, error instanceof Error ? error.message : '导出失败')
    }
  }
}
