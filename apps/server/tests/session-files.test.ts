import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { AgentRuntime } from '../src/agent/runtime.js'
import type { AgentEvent } from '../src/agent/events.js'
import { TOOLS, type ToolContext } from '../src/agent/tools.js'
import { shouldListSessionFiles } from '../src/agent/session-files.js'

const listTool = TOOLS.find((tool) => tool.name === 'list_session_files')

type SourceListBlock = {
  type: string
  payload: {
    title: string
    total: number
    items: Array<{ title: string; platform: string }>
  }
}

function filesContext(overrides: Partial<ToolContext>): ToolContext {
  return overrides as unknown as ToolContext
}

const sampleFiles = [
  {
    id: 'f-1',
    name: 'image.png',
    kind: 'image',
    source: 'upload',
    description: '用户单独上传的图片：image.png',
    createdAt: '2026-11-19T03:13:22.986Z',
    url: '/api/v1/uploads/a.png'
  },
  {
    id: 'f-2',
    name: 'report.docx-图1',
    kind: 'image',
    source: 'document:report.docx',
    description: '来自文档《report.docx》的内嵌图片',
    createdAt: '2026-11-19T03:14:00.000Z',
    url: '/api/v1/uploads/b.png'
  }
]

describe('list_session_files', () => {
  it('lists session files with their source', async () => {
    const outcome = await listTool!.execute(
      { limit: 20 },
      filesContext({ listFiles: () => sampleFiles })
    )

    expect(outcome.ok).toBe(true)
    expect(outcome.summary).toBe('当前会话共 2 个文件')

    const block = outcome.blocks[0] as unknown as SourceListBlock
    expect(block.type).toBe('source_list')
    expect(block.payload.total).toBe(2)
    expect(block.payload.items[0]?.title).toBe('图片：image.png')
    expect(block.payload.items[0]?.platform).toBe('用户上传')
    expect(block.payload.items[1]?.platform).toBe('文档内嵌')
  })

  it('returns an empty list when the session has no files', async () => {
    const outcome = await listTool!.execute({ limit: 20 }, filesContext({ listFiles: () => [] }))

    expect(outcome.ok).toBe(true)
    expect(outcome.summary).toBe('当前会话共 0 个文件')
  })

  it('refuses to run when the user did not ask about session files', async () => {
    const outcome = await listTool!.execute(
      { limit: 20 },
      filesContext({ listFiles: () => sampleFiles, isSessionFilesRequest: false })
    )

    expect(outcome.ok).toBe(false)
    expect(outcome.blocks).toHaveLength(0)
    expect(outcome.summary).toContain('未执行')
  })

  it('runs when the runtime marks the message as a session-file question', async () => {
    const outcome = await listTool!.execute(
      { limit: 20 },
      filesContext({ listFiles: () => sampleFiles, isSessionFilesRequest: true })
    )

    expect(outcome.ok).toBe(true)
    expect(outcome.blocks).toHaveLength(1)
  })
})

describe('shouldListSessionFiles', () => {
  it('accepts explicit questions about uploaded files', () => {
    expect(shouldListSessionFiles('调用我刚刚上传的这个图片')).toBe(true)
    expect(shouldListSessionFiles('我刚才传了什么文件')).toBe(true)
    expect(shouldListSessionFiles('这个会话里有哪些图片')).toBe(true)
  })

  it('rejects plain attachments or unrelated requests', () => {
    expect(shouldListSessionFiles('这张图是真的吗')).toBe(false)
    expect(shouldListSessionFiles('帮我分析一下这条新闻')).toBe(false)
    expect(shouldListSessionFiles('')).toBe(false)
  })
})
type LlmReply = {
  content?: string
  toolCalls?: Array<{ id: string; name: string; arguments: string }>
}

function createRuntime(replies: LlmReply[]) {
  const db = openDatabase(':memory:')
  runMigrations(db)
  let index = 0

  const llm = {
    hasApiKey: () => true,
    stream: async function* () {
      const reply = replies[index] ?? { content: 'done' }
      index += 1
      yield reply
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

describe('session file gating in runtime', () => {
  it('skips list_session_files when the message only carries an attachment', async () => {
    const { db, runtime } = createRuntime([
      { toolCalls: [{ id: 'c1', name: 'list_session_files', arguments: '{"limit":20}' }] },
      { content: '我看不到图片内容，请补充文字。' }
    ])

    try {
      const events: AgentEvent[] = []
      await runtime.run(
        { message: '[本条消息附带的文件]\n1. image.png：/api/v1/uploads/a.png' },
        (event) => events.push(event)
      )

      const result = events.find(
        (event) => event.type === 'tool_result' && event.toolName === 'list_session_files'
      )
      expect(result?.type === 'tool_result' ? result.ok : undefined).toBe(false)
      expect(
        events.some((event) => event.type === 'ui_block' && event.block.type === 'source_list')
      ).toBe(false)
    } finally {
      db.close()
    }
  })

  it('allows list_session_files when the user asks what they uploaded', async () => {
    const { db, runtime } = createRuntime([
      { toolCalls: [{ id: 'c1', name: 'list_session_files', arguments: '{"limit":20}' }] },
      { content: '这个会话里目前没有文件记录。' }
    ])

    try {
      const events: AgentEvent[] = []
      await runtime.run({ message: '我刚才传了什么文件' }, (event) => events.push(event))

      const result = events.find(
        (event) => event.type === 'tool_result' && event.toolName === 'list_session_files'
      )
      expect(result?.type === 'tool_result' ? result.ok : undefined).toBe(true)
      expect(
        events.some((event) => event.type === 'ui_block' && event.block.type === 'source_list')
      ).toBe(true)
    } finally {
      db.close()
    }
  })
})