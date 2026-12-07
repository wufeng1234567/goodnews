const WEIBO_SEARCH_PREFIX = 'https://m.weibo.cn/search?containerid=100103type%3D1%26q%3D'

/** 热搜词条没有固定原文，落到微博移动版站内搜索；PC 搜索页强制登录，移动版访客可直接查看。 */
export function weiboSearchUrl(word: string): string {
  return `${WEIBO_SEARCH_PREFIX}${encodeURIComponent(word.trim())}`
}