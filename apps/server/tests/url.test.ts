import { describe, expect, it } from 'vitest'
import {
  containsSupportedUrl,
  detectPlatformByUrl,
  extractFirstUrl,
  isDeadEcommerceUrl,
  isShortUrl
} from '../src/collectors/url.js'

describe('unified url layer', () => {
  it('extracts the first url from share text and trims punctuation', () => {
    const text = '快来看这个视频 https://www.bilibili.com/video/BV1oWss6FEkC/，很有意思'
    expect(extractFirstUrl(text)).toBe('https://www.bilibili.com/video/BV1oWss6FEkC/')
  })

  it('detects platforms by hostname, including short links', () => {
    expect(detectPlatformByUrl('https://www.bilibili.com/video/BV1oWss6FEkC/')).toBe('bilibili')
    expect(detectPlatformByUrl('https://b23.tv/abcd')).toBe('bilibili')
    expect(detectPlatformByUrl('https://v.douyin.com/abc123/')).toBe('douyin')
    expect(detectPlatformByUrl('https://www.iesdouyin.com/share/video/123')).toBe('douyin')
    expect(detectPlatformByUrl('https://xhslink.com/a/abc')).toBe('xiaohongshu')
    expect(detectPlatformByUrl('https://www.xiaohongshu.com/explore/abc')).toBe('xiaohongshu')
    expect(detectPlatformByUrl('https://item.taobao.com/item.htm?id=675803888565')).toBe('taobao')
    expect(detectPlatformByUrl('https://detail.tmall.com/item.htm?id=675803888565')).toBe('taobao')
    expect(detectPlatformByUrl('https://e.tb.cn/h.g12345')).toBe('taobao')
    expect(detectPlatformByUrl('https://item.jd.com/100012043978.html')).toBe('jd')
    expect(detectPlatformByUrl('https://3.cn/100-abc')).toBe('jd')
  })

  it('detects dead ecommerce wiki 404 urls safely', () => {
    expect(isDeadEcommerceUrl('https://bk.taobao.com/404.html')).toBe(true)
    expect(isDeadEcommerceUrl('https://item.taobao.com/404.html')).toBe(true)
    expect(isDeadEcommerceUrl('https://item.jd.com/404.html')).toBe(true)
    expect(isDeadEcommerceUrl('https://item.taobao.com/item.htm?id=675803888565')).toBe(false)
  })

  it('does not misclassify an xsec token that looks like a BV id', () => {
    const url =
      'https://www.xiaohongshu.com/explore/6a244673000000002003acdc?xsec_token=ABV4RJ9abcdefghijk'
    expect(detectPlatformByUrl(url)).toBe('xiaohongshu')
  })

  it('rejects unsupported hosts and lookalike domains', () => {
    expect(detectPlatformByUrl('https://evil-douyin.com/video/1')).toBeNull()
    expect(detectPlatformByUrl('https://example.com/video/1')).toBeNull()
    expect(extractFirstUrl('没有链接的一段话')).toBeNull()
  })

  it('marks only known short-link hosts as short urls', () => {
    expect(isShortUrl('https://b23.tv/abcd')).toBe(true)
    expect(isShortUrl('https://xhslink.com/a/abc')).toBe(true)
    expect(isShortUrl('https://v.douyin.com/abc')).toBe(true)
    expect(isShortUrl('https://e.tb.cn/abc')).toBe(true)
    expect(isShortUrl('https://3.cn/abc')).toBe(true)
    expect(isShortUrl('https://www.bilibili.com/video/BV1oWss6FEkC/')).toBe(false)
  })

  it('reports whether a message contains a supported url', () => {
    expect(containsSupportedUrl('帮我采集 https://www.douyin.com/video/7300000000000000000')).toBe(
      true
    )
    expect(containsSupportedUrl('帮我看看这个 https://example.com/a')).toBe(false)
  })
})