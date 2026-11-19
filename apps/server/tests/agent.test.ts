import { describe, expect, it } from 'vitest'
import { openDatabase } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { EvaluationRepository } from '../src/infra/db/repositories/evaluation-repository.js'
import { SettingsRepository } from '../src/infra/db/repositories/settings-repository.js'
import { ContentRepository } from '../src/infra/db/repositories/content-repository.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import { ModelConfigService } from '../src/services/model-config/service.js'
import { CommentService } from '../src/services/comments/service.js'
import { ExportService } from '../src/services/export/service.js'
import { HotService } from '../src/services/hot/service.js'
import { AgentRuntime, fallbackAnswer, planSteps } from '../src/agent/runtime.js'
import type { AgentEvent } from '../src/agent/events.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function createRuntime() {
  const dir = mkdtempSync(join(tmpdir(), 'goodnews-agent-'))
  const db = openDatabase(':memory:')
  runMigrations(db)
  const contents = new ContentRepository(db)
  const evaluations = new EvaluationRepository(db)
  const settings = new SettingsRepository(db)
  const secretBox = new SecretBox(dir)
  const modelConfig = new ModelConfigService(settings, secretBox, {
    provider: 'openai-compatible',
    baseUrl: '',
    model: 'deepseek-flash'
  })
  const runtime = new AgentRuntime(db, {
    comments: new CommentService(contents),
    hot: new HotService(db),
    exports: new ExportService(db, contents, join(dir, 'exports')),
    modelConfig,
    evaluations,
    contents
  })
  return { runtime, db, dir }
}

async function collect(runtime: AgentRuntime, message: string): Promise<AgentEvent[]> {
  const events: AgentEvent[] = []
  await runtime.run({ message }, (event) => events.push(event))
  return events
}

describe('agent runtime', () => {
  it('starts and finishes a chat run', async () => {
    const { runtime, db, dir } = createRuntime()
    try {
      const events = await collect(runtime, '你好')
      expect(events[0]?.type).toBe('run_started')
      expect(events.some((event) => event.type === 'text_delta')).toBe(true)
      expect(events.at(-1)?.type).toBe('run_finished')
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('routes model config intent without network', async () => {
    const { runtime, db, dir } = createRuntime()
    try {
      const events = await collect(runtime, '看一下模型配置')
      const toolCall = events.find((event) => event.type === 'tool_call')
      expect(toolCall && toolCall.type === 'tool_call' ? toolCall.toolName : null).toBe(
        'model_config'
      )
      expect(events.at(-1)?.type).toBe('run_finished')
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('routes history intent', async () => {
    const { runtime, db, dir } = createRuntime()
    try {
      const events = await collect(runtime, '查询历史记录')
      const toolCall = events.find((event) => event.type === 'tool_call')
      expect(toolCall && toolCall.type === 'tool_call' ? toolCall.toolName : null).toBe(
        'history_query'
      )
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reports INVALID_ARGUMENT when collect has no url', async () => {
    const { runtime, db, dir } = createRuntime()
    try {
      const events = await collect(runtime, '帮我采集评论')
      const error = events.find((event) => event.type === 'error')
      expect(error && error.type === 'error' ? error.error.code : null).toBe('INVALID_ARGUMENT')
      expect(events.at(-1)?.type).toBe('run_finished')
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reuses the session when sessionId is provided', async () => {
    const { runtime, db, dir } = createRuntime()
    try {
      const first = await collect(runtime, '看一下模型配置')
      const started = first.find((event) => event.type === 'run_started')
      const sessionId = started && started.type === 'run_started' ? started.sessionId : ''
      expect(sessionId).toBeTruthy()

      const secondEvents: AgentEvent[] = []
      await runtime.run({ message: '查询历史记录', sessionId }, (event) =>
        secondEvents.push(event)
      )

      const row = db.prepare('SELECT COUNT(*) AS count FROM agent_sessions').get() as {
        count: number
      }
      expect(row.count).toBe(1)
      const runs = db
        .prepare('SELECT COUNT(*) AS count FROM agent_runs WHERE session_id = ?')
        .get(sessionId) as { count: number }
      expect(runs.count).toBe(2)
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('agent multi-step planning', () => {
  it('plans collect -> evaluate -> export', () => {
    expect(
      planSteps('采集 https://www.bilibili.com/video/BV1xx 的评论，然后评价并导出 Markdown')
    ).toEqual(['collect_comments', 'evaluate_content', 'export_report'])
  })

  it('plans collect + export', () => {
    expect(planSteps('采集这个链接的评论并导出 https://www.bilibili.com/video/BV1xx')).toEqual([
      'collect_comments',
      'export_report'
    ])
  })

  it('plans collect for a bare supported link', () => {
    expect(
      planSteps('https://www.xiaohongshu.com/explore/abc123?xsec_token=XYZ')
    ).toEqual(['collect_comments'])
    expect(planSteps('https://b23.tv/abcd')).toEqual(['collect_comments'])
    expect(
      planSteps('看看这个 https://www.douyin.com/jingxuan?modal_id=7706972902813420838')
    ).toEqual(['collect_comments'])
  })

  it('plans single evaluation for a url', () => {
    expect(planSteps('评价这条内容 https://example.com/a')).toEqual(['evaluate_content'])
  })

  it('returns empty plan for small talk', () => {
    expect(planSteps('你好')).toEqual([])
  })

  it('plans information analysis for a claim', () => {
    expect(planSteps('帮我分析这条消息的原始出处')).toEqual(['analyze_information'])
    expect(planSteps('这个说法可信吗')).toEqual(['analyze_information'])
    expect(planSteps('核实一下这条消息是真的吗')).toEqual(['analyze_information'])
    expect(planSteps('帮我查一下这条消息的来源')).toEqual(['analyze_information'])
  })
})

describe('agent fallback copy', () => {
  it('matches the language of the question', () => {
    expect(fallbackAnswer('帮我看看这条消息是真的吗')).toContain('小红书链接')
    expect(fallbackAnswer('Is this claim true?')).toContain('Bilibili')
    expect(fallbackAnswer('Is this claim true?')).not.toMatch(/[\u4e00-\u9fff]/)
  })
})
