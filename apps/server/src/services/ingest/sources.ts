import type { FeedItem, SourceKind } from './types.js'

export type SeedSource = {
  id: string
  name: string
  platform: string
  kind: SourceKind
  url: string
  intervalMinutes: number
  enabled: boolean
}

/**
 * 首批源：全部纯 HTTP、无需登录。
 * 36氪官方 feed 已改为返回 HTML（2026-11 实测），不再内置；
 * 抖音热榜需要签名、小红书需要登录，均不纳入首发。
 */
export const SEED_SOURCES: SeedSource[] = [
  {
    id: 'src-ithome',
    name: 'IT之家',
    platform: 'ithome',
    kind: 'rss',
    url: 'https://www.ithome.com/rss/',
    intervalMinutes: 30,
    enabled: true
  },
  {
    id: 'src-sspai',
    name: '少数派',
    platform: 'sspai',
    kind: 'rss',
    url: 'https://sspai.com/feed',
    intervalMinutes: 60,
    enabled: true
  },
  {
    id: 'src-solidot',
    name: 'Solidot',
    platform: 'solidot',
    kind: 'rss',
    url: 'https://www.solidot.org/index.rss',
    intervalMinutes: 60,
    enabled: true
  },
  {
    id: 'src-weibo-hot',
    name: '微博热搜',
    platform: 'weibo',
    kind: 'hot',
    url: 'https://weibo.com/ajax/side/hotSearch',
    intervalMinutes: 10,
    enabled: true
  }
]

type WeiboHotPayload = {
  data?: {
    realtime?: Array<{
      word?: string
      note?: string
      num?: number
      label_name?: string
    }>
  }
}

/** 微博热搜接口只给词条，站内搜索需要登录，链接改用百度搜索。 */
export function parseWeiboHot(payload: unknown, limit = 30): FeedItem[] {
  const realtime = (payload as WeiboHotPayload)?.data?.realtime ?? []
  const items: FeedItem[] = []

  for (const entry of realtime.slice(0, limit)) {
    const title = entry.word?.trim()
    if (!title) continue

    const note = entry.note?.trim() ?? ''
    const heat = typeof entry.num === 'number' && entry.num > 0 ? `热度 ${entry.num}` : ''
    const summary = [note, heat].filter(Boolean).join(' · ')

    items.push({
      title,
      // 微博站内搜索需要登录，改用百度搜索，保证点开就能看到内容
      url: `https://www.baidu.com/s?wd=${encodeURIComponent(title)}`,
      content: [summary, '微博热搜词条，微博站内查看需登录；此处链接为百度搜索结果']
        .filter(Boolean)
        .join(' · '),
      author: null,
      publishedAt: null
    })
  }

  return items
}