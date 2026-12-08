import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { parseCommentPage } from '../src/collectors/bilibili.js'
import { parseDouyinComment } from '../src/collectors/douyin.js'
import { parseJdCommentPayload } from '../src/collectors/jd.js'
import { parseTaobaoRatePayload } from '../src/collectors/taobao.js'
import {
  extractInitialComments,
  parseXiaohongshuInitialStateHtml
} from '../src/collectors/xiaohongshu-public.js'
import type { Env } from '../src/config/env.js'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { ContentRepository } from '../src/infra/db/repositories/content-repository.js'
import { SecretBox } from '../src/services/credentials/crypto.js'

describe('5-platform comment user metadata extraction', () => {
  it('extracts authorName, authorUid, authorUrl, ipLocation, and platform authorMeta consistently', () => {
    const bili = parseCommentPage(
      {
        replies: [
          {
            rpid_str: '9001',
            ctime: 1733500000,
            like: 42,
            rcount: 1,
            content: { message: 'B站评论正文' },
            reply_control: { location: 'IP属地：浙江' },
            member: {
              mid: 556677,
              uname: 'B站观察者',
              avatar: 'https://i0.hdslb.com/a.jpg',
              sex: '男',
              level_info: { current_level: 5 },
              vip: { label: { text: '大会员' } }
            },
            replies: []
          }
        ]
      },
      '556677'
    )
    expect(bili.comments[0]).toMatchObject({
      authorName: 'B站观察者',
      authorUid: '556677',
      authorUrl: 'https://space.bilibili.com/556677',
      ipLocation: '浙江',
      authorMeta: { level: 5, vipLabel: '大会员', sex: '男', isUp: true }
    })

    const dy = parseDouyinComment({
      cid: 'dy-1',
      text: '抖音评论',
      digg_count: 18,
      create_time: 1733500100,
      ip_label: '广东',
      label_text: '作者',
      user: {
        uid: '112233',
        sec_uid: 'MS4wLjABAAAtest',
        unique_id: 'dy_demo',
        nickname: '抖音作者君',
        avatar_thumb: { url_list: ['https://p3.douyinpic.com/demo.jpg'] }
      }
    })
    expect(dy).toMatchObject({
      authorName: '抖音作者君',
      authorUid: '112233',
      authorUrl: 'https://www.douyin.com/user/MS4wLjABAAAtest',
      ipLocation: '广东',
      authorMeta: { secUid: 'MS4wLjABAAAtest', uniqueId: 'dy_demo', label: '作者', isAuthor: true }
    })

    const xhsComments = extractInitialComments([
      {
        id: 'xhs-c1',
        content: '小红书首评',
        likeCount: 15,
        createTime: 1733500200,
        ipLocation: '江苏',
        showTags: ['is_author'],
        userInfo: {
          userId: 'xhs-u-99',
          nickname: '小红书达人',
          image: 'https://sns-avatar-qc.xhscdn.com/a.jpg'
        }
      }
    ])
    expect(xhsComments[0]).toMatchObject({
      authorName: '小红书达人',
      authorUid: 'xhs-u-99',
      authorUrl: 'https://www.xiaohongshu.com/user/profile/xhs-u-99',
      ipLocation: '江苏',
      authorMeta: { isAuthor: true, tags: 'is_author' }
    })

    const xhsHtml = `<html><script>window.__INITIAL_STATE__=${JSON.stringify({
      note: {
        noteDetailMap: {
          note999: {
            note: {
              noteId: 'note999',
              title: '笔记测试',
              user: { userId: 'xhs-note-owner', nickname: '博主小新' }
            }
          }
        }
      }
    })}</script></html>`
    const xhsPage = parseXiaohongshuInitialStateHtml(xhsHtml, 'https://www.xiaohongshu.com/explore/note999')
    expect(xhsPage?.content.authorUid).toBe('xhs-note-owner')

    const tb = parseTaobaoRatePayload(
      {
        data: {
          shopName: '旗舰店A',
          sellerId: '777888',
          rateList: [
            {
              id: 'tb-r1',
              userNick: 'b***1',
              userId: 'tb-uid-1',
              ipLocation: '四川',
              skuValueStr: '2kg樱花装',
              vipLevel: '88VIP',
              feedback: '洗得很干净',
              appendedFeed: { appendedFeedback: '两周后依旧满意', intervalDay: 14 },
              reply: { content: '感谢支持' }
            }
          ]
        }
      },
      '987654'
    )
    expect(tb.content.authorUid).toBe('777888')
    expect(tb.comments[0]).toMatchObject({
      authorName: 'b***1',
      authorUid: 'tb-uid-1',
      ipLocation: '四川',
      authorMeta: { sku: '2kg樱花装', vipLevel: '88VIP' }
    })
    expect(tb.comments[0]?.replies[0]).toMatchObject({
      authorName: 'b***1',
      authorUid: 'tb-uid-1',
      authorMeta: { sku: '2kg樱花装', vipLevel: '88VIP', isAppend: true }
    })
    expect(tb.comments[0]?.replies[1]).toMatchObject({
      authorName: '旗舰店A',
      authorMeta: { isSellerReply: true }
    })

    const jd = parseJdCommentPayload(
      {
        comments: [
          {
            id: 5001,
            guid: 'jd-guid-1',
            nickname: 'j***9',
            location: '北京',
            productColor: '海洋蓝',
            productSize: '3L',
            userLevelName: '钻石会员',
            plusAvailable: 201,
            score: 5,
            content: '物流很快味道好闻'
          }
        ]
      },
      '1000888'
    )
    expect(jd.comments[0]).toMatchObject({
      authorName: 'j***9',
      authorUid: 'jd-guid-1',
      ipLocation: '北京',
      authorMeta: { sku: '海洋蓝 3L', userLevel: '钻石会员', isPlus: true, score: 5 }
    })
  })
})

describe('collect records API, comment query filtering, conflict enrichment & export', () => {
  let db: Db
  let app: FastifyInstance
  let dataDir: string

  afterEach(async () => {
    if (app) await app.close()
    if (db) db.close()
    if (dataDir) rmSync(dataDir, { recursive: true, force: true })
  })

  function setup() {
    dataDir = mkdtempSync(join(tmpdir(), 'goodnews-records-'))
    db = openDatabase(':memory:')
    const env: Env = {
      NODE_ENV: 'test',
      PORT: 3000,
      LOG_LEVEL: 'silent',
      DATA_DIR: dataDir,
      LLM_PROVIDER: 'openai-compatible',
      OPENAI_BASE_URL: '',
      OPENAI_API_KEY: '',
      OPENAI_MODEL: 'deepseek-flash'
    }
    app = buildApp(env, { db, secretBox: new SecretBox(dataDir) })
    return new ContentRepository(db)
  }

  it('lists/views/filters/deletes collect records, enriches old comments on re-collect, and exports csv/json', async () => {
    const repo = setup()
    const first = repo.upsertContent(
      {
        platform: 'bilibili',
        contentId: 'BV1rec12345',
        url: 'https://www.bilibili.com/video/BV1rec12345',
        title: 'AI 工具工作流实测复盘',
        author: '开源老李',
        publishedAt: '2026-12-06T08:00:00.000Z',
        raw: { desc: '测试视频简介', tags: ['开源', '效率'] }
      },
      { warnings: ['bilibili_guest_top_preview'] }
    )

    // 先插入一条无用户字段的旧评论
    repo.insertComments(first.id, [
      {
        platformCommentId: 'cm-1',
        parentPlatformCommentId: null,
        text: '这个方案确实省时间',
        likeCount: 10,
        replyCount: 1,
        publishedAt: '2026-12-06T09:00:00.000Z',
        depth: 1,
        replies: []
      }
    ])

    // 再次采集同一视频时补全评论者信息和点赞数，并补充楼中楼
    repo.upsertContent({
      platform: 'bilibili',
      contentId: 'BV1rec12345',
      url: 'https://www.bilibili.com/video/BV1rec12345',
      title: 'AI 工具工作流实测复盘',
      author: '开源老李',
      authorUid: '88001',
      publishedAt: '2026-12-06T08:00:00.000Z',
      raw: { desc: '测试视频简介', tags: ['开源', '效率'] }
    })
    repo.insertComments(first.id, [
      {
        platformCommentId: 'cm-1',
        parentPlatformCommentId: null,
        text: '这个方案确实省时间',
        likeCount: 95,
        replyCount: 1,
        publishedAt: '2026-12-06T09:00:00.000Z',
        depth: 1,
        authorName: '热心网友A',
        authorUid: 'u-991',
        authorUrl: 'https://space.bilibili.com/u-991',
        ipLocation: '湖北',
        authorMeta: { level: 6 },
        replies: [
          {
            platformCommentId: 'cm-1-r1',
            parentPlatformCommentId: 'cm-1',
            text: '请问本地部署需要多少显存？',
            likeCount: 12,
            replyCount: 0,
            publishedAt: '2026-12-06T10:00:00.000Z',
            depth: 2,
            authorName: '网友B',
            authorUid: 'u-992',
            ipLocation: '湖南',
            replies: []
          }
        ]
      }
    ])

    const originHeader = { origin: 'http://127.0.0.1:3000' }

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/comments/records?platform=bilibili&q=工作流',
      headers: originHeader
    })
    expect(listRes.statusCode).toBe(200)
    const listed = listRes.json() as {
      total: number
      items: Array<{ id: string; authorUid: string | null; commentCount: number; parentCount: number; replyCount: number }>
    }
    expect(listed.total).toBe(1)
    expect(listed.items[0]).toMatchObject({
      id: first.id,
      authorUid: '88001',
      commentCount: 2,
      parentCount: 1,
      replyCount: 1
    })

    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/comments/records/${first.id}`,
      headers: originHeader
    })
    expect(detailRes.statusCode).toBe(200)
    expect(detailRes.json().record.warnings).toContain('bilibili_guest_top_preview')

    const commentsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/comments/records/${first.id}/comments?level=reply&q=湖南`,
      headers: originHeader
    })
    expect(commentsRes.statusCode).toBe(200)
    const commentsBody = commentsRes.json() as {
      total: number
      filteredTotal: number
      parentTotal: number
      replyTotal: number
      comments: Array<{ platformCommentId: string; authorName: string; ipLocation: string }>
    }
    expect(commentsBody.total).toBe(2)
    expect(commentsBody.parentTotal).toBe(1)
    expect(commentsBody.replyTotal).toBe(1)
    expect(commentsBody.filteredTotal).toBe(1)
    expect(commentsBody.comments[0]).toMatchObject({
      platformCommentId: 'cm-1-r1',
      authorName: '网友B',
      ipLocation: '湖南'
    })

    // 测试自由导出 CSV 与自定义字段 + filter
    const exportRes = await app.inject({
      method: 'POST',
      url: '/api/v1/exports',
      headers: originHeader,
      payload: {
        targetType: 'content',
        targetId: first.id,
        format: 'csv',
        fields: ['authorName', 'ipLocation', 'text'],
        filter: { level: 'parent' }
      }
    })
    expect(exportRes.statusCode).toBe(202)
    const { id: exportId } = exportRes.json() as { id: string }

    let dlBody = ''
    for (let i = 0; i < 15; i += 1) {
      await new Promise((r) => setTimeout(r, 30))
      const statusRes = await app.inject({ method: 'GET', url: `/api/v1/exports/${exportId}`, headers: originHeader })
      if (statusRes.json().status === 'completed') {
        const dlRes = await app.inject({
          method: 'GET',
          url: `/api/v1/exports/${exportId}/download`,
          headers: originHeader
        })
        expect(dlRes.statusCode).toBe(200)
        expect(dlRes.headers['content-type']).toContain('text/csv')
        dlBody = dlRes.body
        break
      }
    }
    expect(dlBody).toContain('热心网友A,湖北,这个方案确实省时间')
    expect(dlBody).not.toContain('网友B')

    // 测试删除记录级联生效
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/comments/records/${first.id}`,
      headers: originHeader
    })
    expect(delRes.statusCode).toBe(200)
    expect(repo.countComments(first.id)).toBe(0)
  })

  it('upgrades placeholder Douyin title/author on re-collect and prevents regression back to placeholder', () => {
    const repo = setup()
    const initial = repo.upsertContent({
      platform: 'douyin',
      contentId: '7714376571141917971',
      url: 'https://www.douyin.com/video/7714376571141917971',
      title: '抖音视频 7714376571141917971',
      author: null,
      publishedAt: null,
      raw: {}
    })
    expect(initial.title).toBe('抖音视频 7714376571141917971')
    expect(initial.author).toBeNull()

    const upgraded = repo.upsertContent({
      platform: 'douyin',
      contentId: '7714376571141917971',
      url: 'https://www.douyin.com/video/7714376571141917971',
      title: '特厨探店|这是天津第一饼？？',
      author: '特厨隋坡',
      authorUid: '49226450213',
      publishedAt: '2026-12-03T03:30:00.000Z',
      raw: { authorUrl: 'https://www.douyin.com/user/MS4wLjABAAA' }
    })
    expect(upgraded).toMatchObject({
      id: initial.id,
      title: '特厨探店|这是天津第一饼？？',
      author: '特厨隋坡',
      authorUid: '49226450213',
      publishedAt: '2026-12-03T03:30:00.000Z'
    })

    // 后续某次重采若仅拿到占位标题和空作者，不能覆盖已有真实标题/作者
    const preserved = repo.upsertContent({
      platform: 'douyin',
      contentId: '7714376571141917971',
      url: 'https://www.douyin.com/video/7714376571141917971',
      title: '抖音视频 7714376571141917971',
      author: null,
      publishedAt: null,
      raw: {}
    })
    expect(preserved).toMatchObject({
      id: initial.id,
      title: '特厨探店|这是天津第一饼？？',
      author: '特厨隋坡',
      authorUid: '49226450213'
    })
    expect(repo.getRecordDetail(initial.id)?.record).toMatchObject({
      title: '特厨探店|这是天津第一饼？？',
      author: '特厨隋坡',
      authorUid: '49226450213'
    })
  })
})
