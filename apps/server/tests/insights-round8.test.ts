import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import { runMigrations } from '../src/infra/db/migrate.js'
import { ContentRepository } from '../src/infra/db/repositories/content-repository.js'
import { analyzeCommentInsights, parsePastedReviewsText } from '../src/services/comments/insights.js'
import type { CommentService } from '../src/services/comments/service.js'

let db: Db
let repo: ContentRepository

beforeEach(() => {
  db = openDatabase(':memory:')
  runMigrations(db)
  repo = new ContentRepository(db)
})

afterEach(() => {
  db.close()
})

const dummyCommentsService = {} as CommentService

describe('Round 8 insights engine, caching & structured paste hardening', () => {
  it('reuses cached insights_json on contentId when !forceRefresh and bypasses when forceRefresh=true', async () => {
    const stored = repo.upsertContent({
      platform: 'bilibili',
      contentId: 'BV16QJY6LESZ',
      url: 'https://www.bilibili.com/video/BV16QJY6LESZ',
      title: '科普：枪械卡壳处理流程对比',
      author: '装甲车Machinegun',
      publishedAt: null,
      raw: {}
    })
    repo.insertComments(stored.id, [
      {
        platformCommentId: 'b1',
        parentPlatformCommentId: null,
        text: '讲得很清楚，原理一目了然',
        likeCount: 120,
        replyCount: 2,
        publishedAt: null,
        depth: 1,
        replies: [
          {
            platformCommentId: 'b1-1',
            parentPlatformCommentId: 'b1',
            text: '感谢up主严谨科普',
            likeCount: 20,
            replyCount: 0,
            publishedAt: null,
            depth: 2,
            replies: []
          }
        ]
      }
    ])

    const listSpy = vi.spyOn(repo, 'listComments')
    const first = await analyzeCommentInsights(
      { contentId: stored.id },
      { comments: dummyCommentsService, contents: repo }
    )
    expect(listSpy).toHaveBeenCalledTimes(1)

    const cached = await analyzeCommentInsights(
      { contentId: stored.id },
      { comments: dummyCommentsService, contents: repo }
    )
    expect(listSpy).toHaveBeenCalledTimes(1)
    expect(cached.generatedAt).toBe(first.generatedAt)

    const forced = await analyzeCommentInsights(
      { contentId: stored.id, forceRefresh: true },
      { comments: dummyCommentsService, contents: repo }
    )
    expect(listSpy).toHaveBeenCalledTimes(2)
    expect(forced.source.contentId).toBe(stored.id)
  })

  it('excludes meme_humor from controversy topics, handles 感谢辟谣/强得离谱, and avoids accidental commerce scene flip', async () => {
    const res = await analyzeCommentInsights(
      {
        sourcePlatform: 'bilibili',
        productName: '',
        rawText: [
          '这期视频逻辑真的强得离谱，干货满满[doge]',
          '感谢up主出来辟谣，解释非常清楚',
          '好活无语了太典了哈哈[doge]',
          '整活敷衍名场面[doge]',
          '这期只是聊了下物流行业背景不算带货吧',
          '确实有道理，细节讲得很透彻'
        ].join('\n')
      },
      { comments: dummyCommentsService, contents: repo }
    )

    expect(res.source.scene).toBe('discussion')
    expect(res.stats.complaintCount).toBe(2)
    expect(res.topicIdeas.some((t) => t.hookTitle.includes('玩梗调侃与吐槽'))).toBe(false)
    expect(res.topicIdeas.some((t) => t.angle === '争议焦点拆解')).toBe(false)
    expect(res.topComplaints.every((c) => !c.text.includes('强得离谱') && !c.text.includes('辟谣'))).toBe(true)
    expect(res.topPraises.some((c) => c.text.includes('强得离谱'))).toBe(true)
  })

  it('does not switch to daily_care on 1 stray keyword and detects padlock hardware defects accurately', async () => {
    const res = await analyzeCommentInsights(
      {
        sourcePlatform: 'taobao',
        productName: '家用门锁挂锁宿舍柜子户外防水',
        rawText: [
          '锁体厚实，很适合学生宿舍柜子用',
          '刚收到，比想象中小巧，顺手留香小贴士别买错尺寸',
          '户外淋雨半个月就开始生锈，钥匙插进去卡死打不开',
          '质量不行，锁不上而且表面掉漆开裂了',
          '请问放阳台上淋雨会不会生锈吗？',
          '第一次买这种防水挂锁，99%的人估计没注意锁梁直径'
        ].join('\n')
      },
      { comments: dummyCommentsService, contents: repo }
    )

    expect(res.source.scene).toBe('commerce')
    expect(res.source.category).toBe('general')
    // Hardware defects -> 2 complaints (生锈/卡死/打不开 & 锁不上/掉漆/开裂)
    expect(res.stats.complaintCount).toBe(2)
    // "很适合学生宿舍柜子用" in general product -> not misclassified as question
    // Only "请问放阳台上淋雨会不会生锈吗？" is a question
    expect(res.stats.questionCount).toBe(1)
    // "第一次" and "99%的人" must NOT trigger false ad/efficacy compliance warnings
    expect(res.complianceReminders).toEqual([])
  })

  it('isolates blank-line separated reviews, attaches merchant replies, and handles empty-root structured follow-ups', () => {
    const pasted = [
      '锁很结实很满意',
      '商家回复：感谢支持，有任何问题随时联系',
      '',
      '追评：隔天就有点松动了'
    ].join('\n')
    const parsedText = parsePastedReviewsText(pasted)
    expect(parsedText).toHaveLength(3)
    expect(parsedText[1]?.isReply).toBe(true)
    expect(parsedText[1]?.parentId).toBe(parsedText[0]?.id)
    expect(parsedText[1]?.author).toBe('商家回复')
    // Blank line reset lastRootId so standalone follow-up is not attached to item 0
    expect(parsedText[2]?.parentId).toBeNull()

    const taobaoStructured = JSON.stringify({
      rateDetail: {
        rateList: [
          {
            id: 'tb-empty-root',
            rateContent: '此用户没有填写评价。',
            displayUserNick: 't***1',
            appendedFeed: { appendedFeedback: '追评真不错，户外没生锈' },
            sellerReply: '感谢追评认可'
          }
        ]
      }
    })
    const tbItems = parsePastedReviewsText(taobaoStructured)
    expect(tbItems).toHaveLength(2)
    expect(tbItems[0]?.id).toBe('tb-empty-root:append')
    expect(tbItems[0]?.parentId).toBeNull()
    expect(tbItems[1]?.parentId).toBe('tb-empty-root:append')

    const jdStructured = JSON.stringify({
      comments: [
        {
          id: 901,
          guid: 'jd-empty-root',
          content: '系统默认好评',
          nickname: 'j***9',
          afterUserComment: { content: '用了一周稳固好用', days: 7 },
          replyList: [{ id: 902, content: '谢谢反馈', nickname: '京东客服' }]
        }
      ]
    })
    const jdItems = parsePastedReviewsText(jdStructured)
    expect(jdItems).toHaveLength(2)
    expect(jdItems[0]?.id).toBe('901:append')
    expect(jdItems[1]?.parentId).toBe('901:append')
  })
})
