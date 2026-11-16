import { describe, expect, it } from 'vitest'
import {
  extractAwemeId,
  parseDouyinComment,
  parseDouyinUrl,
  fetchDouyinContent
} from '../src/collectors/douyin.js'
import {
  parseXiaohongshuNoteId,
  parseXiaohongshuXsecToken,
  fetchXiaohongshuContent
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

  it('returns CAPABILITY_UNAVAILABLE instead of faking success', async () => {
    await expect(fetchXiaohongshuContent()).rejects.toMatchObject({
      code: 'CAPABILITY_UNAVAILABLE'
    })
  })
})
