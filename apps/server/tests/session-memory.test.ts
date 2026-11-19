import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { AgentRuntime } from '../src/agent/runtime.js'
import type { AgentEvent } from '../src/agent/events.js'
import type { ToolContext } from '../src/agent/tools.js'
import type { LlmMessage } from '../src/services/llm/client.js'

function createRuntime(options: { captured: LlmMessage[][]; replies: string[] }) {
  const db = openDatabase(':memory:')
  runMigrations(db)

  let index = 0
  const llm = {
    hasApiKey: () => true,
    stream: async function* (messages: LlmMessage[]) {
      options.captured.push(messages)
      const reply = options.replies[index] ?? `回答${index + 1}`
      index += 1
      yield { content: reply }
    }
  }

  const runtime = new AgentRuntime(db, {
    llm,
    modelConfig: {
      getPublic: () => ({
        provider: 'openai-compatible',
        baseUrl: '',
        model: 'deepseek-flash',
        hasApiKey: true,
        apiKeyMasked: '****'
      }),
      resolve: () => ({
        provider: 'openai-compatible',
        baseUrl: '',
        model: 'deepseek-flash',
        apiKey: 'sk-test'
      })
    }
  } as unknown as ToolContext)

  return { db, runtime }
}

describe('session memory', () => {
  it('passes prior turns back to the model in the same session', async () => {
    const captured: LlmMessage[][] = []
    const { db, runtime } = createRuntime({ captured, replies: ['第一轮回答', '第二轮回答'] })

    try {
      const firstEvents: AgentEvent[] = []
      await runtime.run({ message: '第一条问题' }, (event) => firstEvents.push(event))

      const sessionId = firstEvents.find((event) => event.type === 'run_started')?.sessionId
      expect(sessionId).toBeTruthy()

      await runtime.run(
        { message: '我前面问过什么？', sessionId },
        () => undefined
      )

      const secondTurn = captured[1] ?? []
      expect(secondTurn.map((message) => message.role)).toEqual([
        'system',
        'user',
        'assistant',
        'user'
      ])
      expect(secondTurn[1]?.content).toBe('第一条问题')
      expect(secondTurn[2]?.content).toBe('第一轮回答')
      expect(secondTurn[3]?.content).toBe('我前面问过什么？')
    } finally {
      db.close()
    }
  })

  it('keeps sessions isolated from each other', async () => {
    const captured: LlmMessage[][] = []
    const { db, runtime } = createRuntime({ captured, replies: ['A', 'B'] })

    try {
      const sessionA: AgentEvent[] = []
      await runtime.run({ message: 'A 的问题' }, (event) => sessionA.push(event))
      const sessionAId = sessionA.find((event) => event.type === 'run_started')?.sessionId

      const sessionB: AgentEvent[] = []
      await runtime.run({ message: 'B 的问题' }, (event) => sessionB.push(event))
      const sessionBId = sessionB.find((event) => event.type === 'run_started')?.sessionId

      expect(sessionAId).not.toBe(sessionBId)

      await runtime.run({ message: 'B 的追问', sessionId: sessionBId }, () => undefined)

      const lastTurn = captured[captured.length - 1] ?? []
      expect(lastTurn.some((message) => message.content === 'A 的问题')).toBe(false)
      expect(lastTurn.some((message) => message.content === 'B 的问题')).toBe(true)
    } finally {
      db.close()
    }
  })

  it('recall_conversation never returns other sessions', async () => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    let index = 0

    const llm = {
      hasApiKey: () => true,
      stream: async function* () {
        index += 1
        if (index === 1) {
          yield { content: 'A 的回答' }
          return
        }
        if (index === 2) {
          yield {
            toolCalls: [{ id: 'c1', name: 'recall_conversation', arguments: '{"limit":10}' }]
          }
          return
        }
        yield { content: 'B 的回答' }
      }
    }

    const runtime = new AgentRuntime(db, {
      llm,
      modelConfig: {
        getPublic: () => ({
          provider: 'openai-compatible',
          baseUrl: '',
          model: 'deepseek-flash',
          hasApiKey: true,
          apiKeyMasked: '****'
        }),
        resolve: () => ({
          provider: 'openai-compatible',
          baseUrl: '',
          model: 'deepseek-flash',
          apiKey: 'sk-test'
        })
      }
    } as unknown as ToolContext)

    try {
      await runtime.run({ message: 'A 的私密问题' }, () => undefined)

      const events: AgentEvent[] = []
      await runtime.run({ message: '我刚才问了什么？' }, (event) => events.push(event))

      const block = events.find((event) => event.type === 'ui_block')
      const payload = JSON.stringify(block ?? {})

      expect(payload).not.toContain('A 的私密问题')
      expect(payload).toContain('我刚才问了什么')
    } finally {
      db.close()
    }
  })
})