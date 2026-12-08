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

  it('keeps full budget/mode options on resume, guards cancel race, and tolerates corrupted cursor_json', async () => {
    const capturedInputs: Array<Record<string, unknown>> = []
    let finishFirst!: (val: unknown) => void
    let callNum = 0

    const raceService = {
      fetchPreview: (input: Record<string, unknown>) => {
        capturedInputs.push(input)
        callNum += 1
        if (callNum === 1) {
          return new Promise((resolve) => {
            finishFirst = resolve
          })
        }
        return Promise.resolve({
          content: {
            platform: 'jd',
            contentId: '100232555859',
            url: 'https://item.jd.com/100232555859.html',
            title: '蓝月亮洗衣液',
            author: '官方旗舰店',
            publishedAt: null,
            raw: {}
          },
          comments: [],
          totalFetched: 5,
          warnings: [],
          localContentId: 'local-jd-1',
          nextCursor: null
        })
      }
    } as unknown as CommentService

    const runner = new JobRunner(db, raceService)
    const id = runner.create({
      url: 'https://item.jd.com/100232555859.html',
      maxComments: 120,
      includeReplies: true,
      sortMode: 'latest',
      ecomMode: 'guarded_comments',
      reviewFilter: 'negative',
      maxParentPages: 6,
      maxReplyRoots: 4,
      maxReplyPagesPerRoot: 2,
      maxTotalRequests: 25
    })

    // Let microtask start running, then cancel before resolve
    await new Promise((r) => setTimeout(r, 15))
    expect(runner.cancel(id)).toBe(true)
    finishFirst({
      content: { platform: 'jd', contentId: '100232555859', url: 'https://item.jd.com/100232555859.html', title: 't', author: null, publishedAt: null, raw: {} },
      comments: [],
      totalFetched: 10,
      warnings: [],
      localContentId: 'local-jd-1',
      nextCursor: null
    })
    await new Promise((r) => setTimeout(r, 15))
    expect(runner.get(id)?.status).toBe('cancelled')

    // Inject next cursor and resume -> all budget & mode options must survive
    db.prepare('UPDATE jobs SET cursor_json = ? WHERE id = ?').run(
      JSON.stringify({
        url: 'https://item.jd.com/100232555859.html',
        maxComments: 120,
        includeReplies: true,
        sortMode: 'latest',
        ecomMode: 'guarded_comments',
        reviewFilter: 'negative',
        maxParentPages: 6,
        maxReplyRoots: 4,
        maxReplyPagesPerRoot: 2,
        maxTotalRequests: 25,
        cursor: 'p2'
      }),
      id
    )
    expect(runner.resume(id)).toBe(true)
    await waitForStatus(runner, id, 'completed')
    expect(capturedInputs[1]).toMatchObject({
      sortMode: 'latest',
      ecomMode: 'guarded_comments',
      reviewFilter: 'negative',
      maxParentPages: 6,
      maxReplyRoots: 4,
      maxReplyPagesPerRoot: 2,
      maxTotalRequests: 25,
      cursor: 'p2'
    })

    // Corrupted cursor_json should safely degrade to {} without crashing get()
    db.prepare('UPDATE jobs SET cursor_json = ? WHERE id = ?').run('{broken-json', id)
    expect(runner.get(id)?.cursor).toEqual({})
  })
})
