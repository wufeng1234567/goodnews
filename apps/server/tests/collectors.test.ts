import { describe, expect, it } from 'vitest'
import { parseBilibiliUrl, parseCommentPage, parseReplyPage } from '../src/collectors/bilibili.js'
import { extractAwemeId, parseDouyinUrl } from '../src/collectors/douyin.js'
import { detectPlatform } from '../src/collectors/index.js'

describe('collectors parsing', () => {
  it('parses bilibili BV and av urls', () => {
    expect(parseBilibiliUrl('https://www.bilibili.com/video/BV1xx411c7mD')).toEqual({
      bvid: 'BV1xx411c7mD'
    })
    expect(parseBilibiliUrl('https://www.bilibili.com/video/av12345')).toEqual({ aid: 12345 })
    expect(parseBilibiliUrl('https://example.com/nothing')).toBeNull()
  })

  it('parses a bilibili comment page', () => {
    const page = parseCommentPage({
      replies: [
        {
          rpid: 111,
          like: 3,
          rcount: 2,
          ctime: 1700000000,
          content: { message: '测试评论' }
        }
      ],
      cursor: { next: 2, is_end: false }
    })

    expect(page.comments).toHaveLength(1)
    expect(page.comments[0]?.platformCommentId).toBe('111')
    expect(page.comments[0]?.text).toBe('测试评论')
    expect(page.comments[0]?.depth).toBe(1)
    expect(page.next).toBe('2')
    expect(page.isEnd).toBe(false)
  })

  it('marks the last comment page', () => {
    const page = parseCommentPage({ replies: [], cursor: { next: 0, is_end: true } })
    expect(page.isEnd).toBe(true)
    expect(page.next).toBeNull()
  })

  it('parses reply pages with parent id', () => {
    const replies = parseReplyPage(
      {
        replies: [
          { rpid: 222, like: 1, rcount: 0, ctime: 1700000000, content: { message: '楼中楼' } }
        ]
      },
      '111'
    )

    expect(replies[0]?.parentPlatformCommentId).toBe('111')
    expect(replies[0]?.depth).toBe(2)
  })

  it('parses douyin share urls and aweme id', () => {
    const url = parseDouyinUrl('看看这个 https://v.douyin.com/abc123/ 复制打开')
    expect(url).toContain('v.douyin.com')
    expect(extractAwemeId('https://www.douyin.com/video/7300000000000000000')).toBe(
      '7300000000000000000'
    )
  })

  it('detects platform from url', () => {
    expect(detectPlatform('https://www.bilibili.com/video/BV1xx411c7mD')).toBe('bilibili')
    expect(detectPlatform('https://v.douyin.com/abc123/')).toBe('douyin')
    expect(detectPlatform('https://www.xiaohongshu.com/explore/abc')).toBe('xiaohongshu')
    expect(
      detectPlatform(
        'https://www.xiaohongshu.com/explore/6a244673000000002003acdc?xsec_token=ABV4RJ9IlZiAWFb54OiNoq7muhFGxAJAFaXIT4lJ0EJgM='
      )
    ).toBe('xiaohongshu')
    expect(detectPlatform('https://www.douyin.com/jingxuan?modal_id=7706972902813420838')).toBe(
      'douyin'
    )
    expect(() => detectPlatform('https://example.com/x')).toThrow(/无法识别的平台/)
  })
})
