import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GoodNewsClient } from '../src/client.js'
import { createGoodNewsMcpServer } from '../src/server.js'

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!()
  }
})

async function connectPair(mockClient: GoodNewsClient) {
  const server = createGoodNewsMcpServer(mockClient)
  const client = new Client({ name: 'round7-test', version: '0.1.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  cleanups.push(async () => {
    await client.close().catch(() => undefined)
    await server.close().catch(() => undefined)
  })
  return client
}

describe('Round 7 MCP social collect & record hardening', () => {
  it('fetches extra level=reply comments when record has replies missing from top-80, and guides on 404', async () => {
    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async (_method: string, path: string) => {
        if (path === '/comments/records/missing-id') {
          throw new Error('HTTP 404 采集记录不存在')
        }
        if (path === '/comments/records/rec-1') {
          return {
            record: {
              id: 'rec-1',
              platform: 'bilibili',
              contentId: 'BV16QJY6LESZ',
              url: 'https://www.bilibili.com/video/BV16QJY6LESZ',
              title: '军事科普实测',
              author: '装甲车Machinegun',
              authorUid: '650899373',
              publishedAt: '2026-10-17T09:00:00.000Z',
              collectedAt: '2026-12-08T06:00:00.000Z',
              commentCount: 120,
              parentCount: 100,
              replyCount: 20,
              hasInsights: false,
              scene: 'discussion',
              warnings: [],
              raw: {}
            },
            insights: null,
            insightsUpdatedAt: null
          }
        }
        if (path.includes('level=all')) {
          return {
            contentId: 'rec-1',
            total: 120,
            filteredTotal: 120,
            parentTotal: 100,
            replyTotal: 20,
            comments: [
              {
                id: 'c1',
                platformCommentId: 'p-1',
                parentPlatformCommentId: null,
                text: '这条父评点赞很高',
                likeCount: 500,
                replyCount: 12,
                publishedAt: '2026-10-17T10:00:00.000Z',
                depth: 1,
                authorName: '观众甲',
                authorUid: '101'
              }
            ]
          }
        }
        if (path.includes('level=reply')) {
          return {
            contentId: 'rec-1',
            total: 120,
            filteredTotal: 20,
            parentTotal: 100,
            replyTotal: 20,
            comments: [
              {
                id: 'r1',
                platformCommentId: 'sub-1',
                parentPlatformCommentId: 'p-1',
                text: '补充真实操作细节楼中楼',
                likeCount: 88,
                replyCount: 0,
                publishedAt: '2026-10-17T11:00:00.000Z',
                depth: 2,
                authorName: '老兵乙',
                authorUid: '202',
                authorUrl: 'https://space.bilibili.com/202',
                authorMeta: { level: 6 }
              }
            ]
          }
        }
        return {}
      }),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }

    const client = await connectPair(mockClient)
    const missingRes = await client.callTool({
      name: 'goodnews_collect_comments',
      arguments: { recordId: 'missing-id' }
    })
    const missingText = (missingRes.content as Array<{ text?: string }>)[0]?.text ?? ''
    expect(missingText).toContain('未找到采集记录')
    expect(missingText).toContain('url')

    const okRes = await client.callTool({
      name: 'goodnews_collect_comments',
      arguments: { recordId: 'rec-1' }
    })
    const parsed = JSON.parse((okRes.content as Array<{ text: string }>)[0]!.text) as {
      topSubReplies: Array<{ id: string; parentPreview?: string | null; authorUrl?: string }>
    }
    expect(parsed.topSubReplies).toHaveLength(1)
    expect(parsed.topSubReplies[0]?.id).toBe('sub-1')
    expect(parsed.topSubReplies[0]?.parentPreview).toBe('这条父评点赞很高')
    expect(parsed.topSubReplies[0]?.authorUrl).toBe('https://space.bilibili.com/202')
  })

  it('forwards authorUid, authorUrl and authorMeta in URL collection mode', async () => {
    const mockClient: GoodNewsClient = {
      requestJson: vi.fn(async (method: string, path: string) => {
        if (method === 'POST' && path === '/comments/fetch') {
          return {
            localContentId: 'local-1',
            totalFetched: 1,
            warnings: [],
            content: {
              platform: 'bilibili',
              contentId: 'BV16QJY6LESZ',
              url: 'https://www.bilibili.com/video/BV16QJY6LESZ',
              title: '军事言论鉴定',
              author: '装甲车Machinegun',
              authorUid: '650899373',
              publishedAt: '2026-10-17T09:00:00.000Z',
              raw: {}
            },
            comments: [
              {
                platformCommentId: 'cm-1',
                parentPlatformCommentId: null,
                text: '条理清晰',
                likeCount: 66,
                replyCount: 0,
                publishedAt: '2026-10-17T09:30:00.000Z',
                depth: 1,
                authorName: '热心读者',
                authorUid: '777',
                authorUrl: 'https://space.bilibili.com/777',
                ipLocation: '江苏',
                authorMeta: { level: 5 },
                replies: []
              }
            ]
          }
        }
        return {}
      }),
      streamCapture: vi.fn(async () => ({ batches: [], usedAccounts: [], warnings: [], totalItems: 0 }))
    }

    const client = await connectPair(mockClient)
    const res = await client.callTool({
      name: 'goodnews_collect_comments',
      arguments: { url: 'https://www.bilibili.com/video/BV16QJY6LESZ' }
    })
    const parsed = JSON.parse((res.content as Array<{ text: string }>)[0]!.text) as {
      authorUid?: string
      comments: Array<{ authorUrl?: string; authorMeta?: { level?: number } }>
    }
    expect(parsed.authorUid).toBe('650899373')
    expect(parsed.comments[0]?.authorUrl).toBe('https://space.bilibili.com/777')
    expect(parsed.comments[0]?.authorMeta).toEqual({ level: 5 })
  })
})
