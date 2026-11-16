import { describe, expect, it } from 'vitest'
import {
  extractAwemeId,
  parseDouyinComment,
  parseDouyinUrl,
  fetchDouyinContent
} from '../src/collectors/douyin.js'
import {
  parseXiaohongshuComments,
  parseXiaohongshuContent,
  parseXiaohongshuNoteId,
  parseXiaohongshuSubComments,
  parseXiaohongshuXsecToken
} from '../src/collectors/xiaohongshu.js'

describe('douyin collector', () => {
  it('parses share url and aweme id', () => {
    const url = parseDouyinUrl('看看 https://v.douyin.com/abc123/ 复制打开')
    expect(url).toContain('v.douyin.com')
    expect(extractAwemeId('https://www.douyin.com/video/7300000000000000000')).toBe(
      '7300000000000000000'
    )
    expect(
      extractAwemeId('https://www.douyin.com/jingxuan?modal_id=7706972902813420838')
    ).toBe('7706972902813420838')
  })

  it('parses comment fields', () => {
    const comment = parseDouyinComment({
      cid: '721234567890',
      text: '测试评论',
      digg_count: '1.2万',
      reply_comment_total: 3,
      create_time: 1700000000
    })
    expect(comment.platformCommentId).toBe('721234567890')
    expect(comment.text).toBe('测试评论')
    expect(comment.likeCount).toBe(12000)
    expect(comment.replyCount).toBe(3)
    expect(comment.depth).toBe(1)
    expect(comment.publishedAt).toBeTruthy()
  })

  it('marks replies with parent and depth 2', () => {
    const reply = parseDouyinComment({ cid: '99', text: '楼中楼' }, '88')
    expect(reply.parentPlatformCommentId).toBe('88')
    expect(reply.depth).toBe(2)
  })

  it('returns AUTH_REQUIRED for detail without a login session', async () => {
    await expect(fetchDouyinContent('')).rejects.toMatchObject({
      code: 'AUTH_REQUIRED'
    })
  })
})

describe('xiaohongshu collector', () => {
  it('parses note id and xsec token', () => {
    const url = 'https://www.xiaohongshu.com/explore/abc123?xsec_token=XYZ'
    expect(parseXiaohongshuNoteId(url)).toBe('abc123')
    expect(parseXiaohongshuXsecToken(url)).toBe('XYZ')
  })

  it('extracts note content from a feed payload', () => {
    const content = parseXiaohongshuContent(
      [
        {
          data: {
            items: [
              {
                note_card: {
                  note_id: 'note1',
                  display_title: '测试标题',
                  desc: '正文',
                  user: { nickname: '作者甲' },
                  time: 1_700_000_000_000
                }
              }
            ]
          }
        }
      ],
      'https://www.xiaohongshu.com/explore/note1?xsec_token=X'
    )

    expect(content).toMatchObject({
      platform: 'xiaohongshu',
      contentId: 'note1',
      title: '测试标题',
      author: '作者甲'
    })
    expect(content?.publishedAt).toBeTruthy()
  })

  it('builds a comment tree and parses counts', () => {
    const result = parseXiaohongshuComments(
      [
        {
          data: {
            comments: [
              {
                id: 'c1',
                content: '一级评论',
                like_count: '1.2万',
                sub_comment_count: 1,
                create_time: 1_700_000_000,
                sub_comments: [
                  { id: 'c2', content: '楼中楼', like_count: 3, create_time: 1_700_000_100 }
                ]
              }
            ]
          }
        }
      ],
      10,
      true
    )

    expect(result.totalFetched).toBe(2)
    expect(result.comments[0]?.likeCount).toBe(12000)
    expect(result.comments[0]?.replies[0]?.parentPlatformCommentId).toBe('c1')
    expect(result.comments[0]?.replies[0]?.depth).toBe(1)
  })

  it('parses sub-comment pages and groups them by root id', () => {
    const parsed = parseXiaohongshuSubComments([
      {
        rootId: 'c1',
        payload: {
          data: {
            has_more: true,
            comments: [
              { id: 's1', content: '子评论 1', like_count: 3 },
              { id: 's2', content: '子评论 2' }
            ]
          }
        }
      }
    ])

    expect(parsed.replies.get('c1')?.map((reply) => reply.platformCommentId)).toEqual([
      's1',
      's2'
    ])
    expect(parsed.replies.get('c1')?.[0]?.parentPlatformCommentId).toBe('c1')
    expect(parsed.hasMore.has('c1')).toBe(true)
  })

  it('drops replies when includeReplies is false', () => {
    const result = parseXiaohongshuComments(
      [
        {
          data: {
            comments: [
              {
                id: 'c1',
                content: '一级评论',
                sub_comment_count: 5,
                sub_comments: [{ id: 'c2', content: '楼中楼' }]
              }
            ]
          }
        }
      ],
      10,
      false
    )

    expect(result.totalFetched).toBe(1)
    expect(result.comments[0]?.replies).toHaveLength(0)
  })
})
