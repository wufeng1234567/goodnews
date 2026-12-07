import { detectPlatformByUrl, extractFirstUrl } from '../collectors/url.js'
import type { ToolName } from './tools.js'

/** 允许规划阶段提前引用即将总装的新工具，避免独立文件编译受阻。 */
export type PlannedToolName =
  | ToolName
  | 'fetch_global_hot'
  | 'keyword_search'
  | 'x_bloggers_digest'

const FALLBACK_ANSWER_ZH =
  '直接发我 Bilibili / 抖音 / 小红书链接即可自动识别平台并采集评论，也可以加一句“采集评论，然后评价并导出 Markdown”。另外支持：热点新闻、评价内容、查询历史、修改模型配置。'

const FALLBACK_ANSWER_EN =
  'Send me a Bilibili / Douyin / Xiaohongshu link and I will detect the platform and collect the comments. You can also add "collect the comments, then evaluate and export as Markdown". Also supported: hot news, content evaluation, history query and model configuration.'

// 仅在 x 前加词边界，避免中文字符“台”后接中文或句末时 \b 失效
const GLOBAL_HOT_PATTERN =
  /外网|海外|推特|twitter|\bx\s*平台|\bx\.com|全球热点|海外热点|外媒/i

const KEYWORD_SEARCH_PATTERN =
  /羊毛|白嫖|低价|跨区|改区|换区|学生认证|教育认证|会员|优惠|折扣|怎么买|免费领|全网搜|搜一下|找.{0,6}渠道|搜.{0,6}方法/i

const X_BLOGGERS_PATTERN =
  /关注.{0,4}博主|重点博主|博主.{0,6}(动态|推文|干货|羊毛|发了什么)|我的关注流/i

/** 无 Key 或模型失败时的固定话术：跟随提问语言，避免英文提问拿到中文提示。 */
export function fallbackAnswer(message: string): string {
  return /[\u4e00-\u9fff]/.test(message) ? FALLBACK_ANSWER_ZH : FALLBACK_ANSWER_EN
}

/** 提取文本中的首个 URL，供多步规划判断平台与意图。 */
export function detectUrl(message: string): string | null {
  return extractFirstUrl(message)
}

/** 剥离礼貌用语和热榜泛词，提取核心检索关键词。 */
export function extractKeyword(message: string): string {
  const cleaned = message
    .replace(/帮我|请|一下|看看|查查|热点|新闻|搜索|资讯|关于|的/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.length > 0 ? cleaned.slice(0, 60) : message.slice(0, 60)
}

/** 从提问中解析期望采集条数，默认 20 条并钳制在 1–5000。 */
export function extractCount(message: string): number {
  const match = message.match(/(\d+)\s*条/)
  if (!match?.[1]) return 20
  return Math.min(Math.max(Number(match[1]), 1), 5_000)
}

/**
 * 多步规划：采集 → 评价 → 导出，以及外网热点/国内热搜/信息核实路由。
 * 信息核实优先于外网热点关键词，防止“核实推特传言”被误判为单纯刷榜单。
 */
export function planSteps(message: string): PlannedToolName[] {
  const url = detectUrl(message)
  const supportedUrl = Boolean(url && detectPlatformByUrl(url))
  const wantsCollect = /评论|采集|抓取/.test(message)
  const wantsEvaluate = /评价|核查|评估/.test(message)
  const wantsExport = /导出|下载/.test(message)

  if (supportedUrl) {
    const steps: PlannedToolName[] = ['collect_comments']
    if (wantsEvaluate) steps.push('evaluate_content')
    if (wantsExport) steps.push('export_report')
    return steps
  }

  if (url && wantsCollect) {
    const steps: PlannedToolName[] = ['collect_comments']
    if (wantsEvaluate) steps.push('evaluate_content')
    if (wantsExport) steps.push('export_report')
    return steps
  }

  if (url && wantsEvaluate) {
    const steps: PlannedToolName[] = ['evaluate_content']
    if (wantsExport) steps.push('export_report')
    return steps
  }

  if (wantsCollect) return ['collect_comments']
  if (wantsEvaluate) return ['evaluate_content']
  if (/分析|核实|查出处|出处|来源|可信|是真的吗/.test(message)) return ['analyze_information']
  if (X_BLOGGERS_PATTERN.test(message)) return ['x_bloggers_digest']
  if (KEYWORD_SEARCH_PATTERN.test(message)) return ['keyword_search']
  if (GLOBAL_HOT_PATTERN.test(message)) return ['fetch_global_hot']
  if (/热点|新闻|搜索|资讯/.test(message)) return ['fetch_hot']
  if (wantsExport) return ['export_report']
  if (/历史|记录|回放/.test(message)) return ['history_query']
  if (/模型|设置|配置/.test(message)) return ['model_config']
  return []
}
