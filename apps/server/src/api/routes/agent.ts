import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { AgentRuntime } from '../../agent/runtime.js'
import type { AgentEvent } from '../../agent/events.js'
import type { Db } from '../../infra/db/connection.js'

const runSchema = z.object({
  message: z.string().min(1).max(20_000),
  sessionId: z.string().optional(),
  contentId: z.string().optional(),
  imageIds: z.array(z.string()).max(6).optional(),
  webSearch: z.boolean().optional()
})

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no'
} as const

function writeEvent(write: (chunk: string) => void, event: AgentEvent): void {
  write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
}

export async function agentRoutes(
  app: FastifyInstance,
  runtime: AgentRuntime,
  db: Db
): Promise<void> {
  app.post('/agent/runs', async (request, reply) => {
    const input = runSchema.parse(request.body)
    const runId = randomUUID()

    reply.hijack()
    reply.raw.writeHead(200, SSE_HEADERS)
    const heartbeat = setInterval(() => reply.raw.write(': ping\n\n'), 15_000)

    // 客户端断开（用户点停止/关闭页面）时取消底层任务；
    // 注意必须监听响应连接，request 的 close 在请求体读完后就会触发。
    reply.raw.on('close', () => {
      if (!reply.raw.writableEnded) runtime.cancel(runId)
    })

    try {
      await runtime.run(input, (event) => writeEvent((chunk) => reply.raw.write(chunk), event), {
        runId
      })
    } finally {
      clearInterval(heartbeat)
      reply.raw.end()
    }
  })

  app.get('/agent/runs/:id/events', async (request, reply) => {
    const { id } = request.params as { id: string }
    const row = db.prepare('SELECT steps_json FROM agent_runs WHERE id = ?').get(id) as
      { steps_json: string } | undefined
    if (!row) throw Object.assign(new Error('运行不存在'), { statusCode: 404 })

    reply.hijack()
    reply.raw.writeHead(200, SSE_HEADERS)
    const events = JSON.parse(row.steps_json) as AgentEvent[]
    for (const event of events) {
      writeEvent((chunk) => reply.raw.write(chunk), event)
    }
    reply.raw.end()
  })

  app.post('/agent/runs/:id/cancel', async (request) => {
    const { id } = request.params as { id: string }
    const cancelled = runtime.cancel(id)
    if (!cancelled) {
      throw Object.assign(new Error('运行不存在或已结束'), { statusCode: 404 })
    }
    return { id, status: 'cancelled' }
  })

  app.get('/agent/sessions', async () => {
    const rows = db
      .prepare(
        'SELECT id, title, created_at, updated_at FROM agent_sessions ORDER BY updated_at DESC LIMIT 50'
      )
      .all()
    return { items: rows }
  })

  app.get('/agent/sessions/:id', async (request) => {
    const { id } = request.params as { id: string }
    const runs = db
      .prepare(
        'SELECT id, status, input_text, steps_json, started_at, finished_at FROM agent_runs WHERE session_id = ? ORDER BY started_at ASC'
      )
      .all(id) as Array<{
      id: string
      status: string
      input_text: string | null
      steps_json: string
      started_at: string
      finished_at: string | null
    }>

    return {
      sessionId: id,
      runs: runs.map((run) => ({
        id: run.id,
        status: run.status,
        inputText: run.input_text ?? '',
        events: JSON.parse(run.steps_json) as unknown,
        startedAt: run.started_at,
        finishedAt: run.finished_at
      }))
    }
  })

  app.delete('/agent/sessions/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = db.prepare('DELETE FROM agent_sessions WHERE id = ?').run(id)
    if (result.changes === 0) {
      return reply.code(404).send({ code: 'NOT_FOUND', message: '会话不存在' })
    }
    return { id, deleted: true }
  })
}
