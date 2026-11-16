import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { JobRunner } from '../src/services/comments/job-runner.js'
import type { CommentService } from '../src/services/comments/service.js'

let db: Db

beforeEach(() => {
  db = openDatabase(':memory:')
  runMigrations(db)
})

afterEach(() => {
  db.close()
})

export const cursorCalls: Array<string | undefined> = []

function fakeService(nextCursor: string | null): CommentService {
  return {
    fetchPreview: async (input: { cursor?: string }) => {
      cursorCalls.push(input.cursor)
      return {
        content: {
          platform: 'douyin',
          contentId: '7300000000000000000',
          url: 'https://www.douyin.com/video/7300000000000000000',
          title: '抖音视频',
          author: null,
          publishedAt: null,
          raw: {}
        },
        comments: [],
        totalFetched: 2,
        warnings: [],
        localContentId: 'local-content-1',
        nextCursor
      }
    }
  } as unknown as CommentService
}

async function waitForStatus(runner: JobRunner, id: string, status: string): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    const job = runner.get(id)
    if (job?.status === status) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`job did not reach ${status}`)
}

describe('job runner cursor', () => {
  it('stores the next cursor after completion', async () => {
    const runner = new JobRunner(db, fakeService('cursor-2'))
    const id = runner.create({
      url: 'https://www.douyin.com/video/7300000000000000000',
      maxComments: 50,
      includeReplies: true
    })

    await waitForStatus(runner, id, 'completed')
    const job = runner.get(id)
    expect(job?.cursor.cursor).toBe('cursor-2')
    expect(job?.cursor.contentId).toBe('local-content-1')
    expect(job?.total).toBe(2)
  })

  it('can resume from a saved cursor', async () => {
    cursorCalls.length = 0
    const runner = new JobRunner(db, fakeService('cursor-2'))
    const id = runner.create({
      url: 'https://www.douyin.com/video/7300000000000000000',
      maxComments: 50,
      includeReplies: true
    })
    await waitForStatus(runner, id, 'completed')

    expect(runner.resume(id)).toBe(true)
    await waitForStatus(runner, id, 'completed')
    expect(cursorCalls).toEqual([undefined, 'cursor-2'])
  })

  it('refuses to resume when there is no cursor', async () => {
    const runner = new JobRunner(db, fakeService(null))
    const id = runner.create({
      url: 'https://www.bilibili.com/video/BV1xx411c7mD',
      maxComments: 20,
      includeReplies: false
    })
    await waitForStatus(runner, id, 'completed')
    expect(runner.resume(id)).toBe(false)
  })
})
