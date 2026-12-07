import { formatExactTime } from '@/api/intel'
import type {
  KeywordSearchChannel,
  KeywordSearchFocusPreset,
  KeywordSearchItem,
  KeywordSearchScope,
  KeywordSearchTimeRange
} from '@/api/search'

export type SearchScenePreset = {
  label: string
  query: string
  scope: KeywordSearchScope
  timeRange: KeywordSearchTimeRange
  focusPreset: KeywordSearchFocusPreset
  customPrompt?: string
}

export type SearchSceneCategory = {
  id: string
  label: string
  presets: SearchScenePreset[]
}

export const SEARCH_FOCUS_OPTIONS: Array<{
  value: KeywordSearchFocusPreset
  label: string
  tip: string
}> = [
  { value: 'auto', label: '综合提炼', tip: '自动识别检索意图并提炼核心结论' },
  { value: 'deals', label: '专找羊毛渠道', tip: '聚焦免费额度、折扣与活动渠道' },
  { value: 'learn', label: '学习教程', tip: '优先官方、活跃仓库与社区口碑，降权内容农场' },
  { value: 'pitfalls', label: '避坑与风控', tip: '重点排查封号、风控、失效与社区踩坑反馈' },
  { value: 'alternatives', label: '对比平替方案', tip: '横向对比同类工具、开源平替与性价比' },
  { value: 'tech_updates', label: '技术与新发布', tip: '追踪模型发布、版本更新与开源项目动态' }
]

export const SEARCH_SCENE_CATEGORIES: SearchSceneCategory[] = [
  {
    id: 'deals',
    label: '羊毛与额度',
    presets: [
      {
        label: 'Gemini 免费/学生',
        query: 'gemini 免费 学生',
        scope: 'all',
        timeRange: '30d',
        focusPreset: 'deals',
        customPrompt: '优先列明免费资格、地区限制与有效期'
      },
      {
        label: 'Claude 免费额度',
        query: 'claude 免费 额度 API',
        scope: 'overseas',
        timeRange: '30d',
        focusPreset: 'deals'
      },
      {
        label: '国内大模型福利',
        query: 'DeepSeek 豆包 通义 免费额度',
        scope: 'domestic',
        timeRange: '30d',
        focusPreset: 'deals'
      }
    ]
  },
  {
    id: 'consumer_reviews',
    label: '消费口碑',
    presets: [
      {
        label: '洗衣液多品横评',
        query: '洗衣液 测评 横评',
        scope: 'domestic',
        timeRange: '90d',
        focusPreset: 'alternatives',
        customPrompt: '对比真实去渍力、留香与性价比，排除纯商单软广'
      },
      {
        label: '日化洗护避坑红黑榜',
        query: '香氛洗衣液 避坑 成分',
        scope: 'domestic',
        timeRange: '90d',
        focusPreset: 'pitfalls'
      },
      {
        label: '帕尼缇娜 / 竞品口碑',
        query: '洗衣液 留香 去渍 对比',
        scope: 'domestic',
        timeRange: 'all',
        focusPreset: 'auto'
      }
    ]
  },
  {
    id: 'learn',
    label: '学习教程',
    presets: [
      {
        label: 'Rust 路线与实战',
        query: 'Rust 学习 路线图 实战 教程',
        scope: 'all',
        timeRange: '90d',
        focusPreset: 'learn',
        customPrompt: '优先官方文档、活跃仓库与社区口碑书单'
      },
      {
        label: 'AI Agent / MCP 教程',
        query: 'AI Agent MCP tutorial roadmap',
        scope: 'all',
        timeRange: '90d',
        focusPreset: 'learn'
      },
      {
        label: '系统设计开源书单',
        query: 'system design roadmap best resources',
        scope: 'overseas',
        timeRange: '90d',
        focusPreset: 'learn'
      }
    ]
  },
  {
    id: 'alternatives',
    label: '低价与平替',
    presets: [
      {
        label: 'ChatGPT 跨区订阅',
        query: 'ChatGPT Plus 跨区 低价',
        scope: 'all',
        timeRange: '30d',
        focusPreset: 'alternatives',
        customPrompt: '对比官方跨区价格与账号风险，排除代充'
      },
      {
        label: 'Cursor 开源平替',
        query: 'Cursor 免费 平替 开源',
        scope: 'overseas',
        timeRange: '30d',
        focusPreset: 'alternatives'
      },
      {
        label: '本地开源模型',
        query: '开源 本地部署 大模型 推荐',
        scope: 'all',
        timeRange: '30d',
        focusPreset: 'alternatives'
      }
    ]
  },
  {
    id: 'pitfalls',
    label: '避坑预警',
    presets: [
      {
        label: 'X / AI 封号潮',
        query: '封号 风控 冻结 原因',
        scope: 'overseas',
        timeRange: '7d',
        focusPreset: 'pitfalls',
        customPrompt: '重点提炼触发风控的操作特征与规避建议'
      },
      {
        label: '跑路与停服避雷',
        query: '跑路 骗局 停服 避坑',
        scope: 'all',
        timeRange: '30d',
        focusPreset: 'pitfalls'
      }
    ]
  },
  {
    id: 'tech_updates',
    label: '前沿与时政',
    presets: [
      {
        label: 'AI 模型新发布',
        query: 'release model open source AI',
        scope: 'overseas',
        timeRange: '7d',
        focusPreset: 'tech_updates'
      },
      {
        label: '芯片出口与算力',
        query: 'AI 芯片 出口 算力 管制',
        scope: 'all',
        timeRange: '7d',
        focusPreset: 'tech_updates'
      },
      {
        label: 'AI Agent 热门项目',
        query: 'AI agent MCP open source',
        scope: 'overseas',
        timeRange: '7d',
        focusPreset: 'tech_updates'
      }
    ]
  }
]

export const SEARCH_CHANNEL_META: Array<{ id: KeywordSearchChannel; label: string }> = [
  { id: 'x', label: 'X 推文' },
  { id: 'reddit', label: 'Reddit' },
  { id: 'web', label: 'AI 联网' },
  { id: 'bilibili', label: 'B站视频' },
  { id: 'domestic_news', label: '国内新闻' },
  { id: 'zh_guides', label: '中文攻略' },
  { id: 'github', label: 'GitHub' },
  { id: 'hn', label: 'HN' }
]

export const SEARCH_CHANNEL_LABEL_MAP: Record<KeywordSearchChannel, string> = {
  x: 'X 推文',
  reddit: 'Reddit 讨论',
  web: 'AI 联网',
  bilibili: 'B站视频',
  domestic_news: '国内新闻',
  zh_guides: '中文攻略',
  github: 'GitHub 项目',
  hn: 'Hacker News'
}

export const SEARCH_TIME_RANGE_LABELS: Record<KeywordSearchTimeRange, string> = {
  '24h': '24小时内',
  '7d': '近 7 天',
  '30d': '近 30 天',
  '90d': '近 3 个月',
  all: '不限时间'
}

export const SEARCH_CHANNEL_BADGE: Record<KeywordSearchChannel, string> = {
  x: 'X',
  reddit: 'Reddit',
  web: 'AI 联网',
  bilibili: 'B站',
  domestic_news: '国内新闻',
  zh_guides: '攻略',
  github: 'GitHub',
  hn: 'HN'
}

export function formatSearchTime(value: string | null): string {
  return formatExactTime(value)
}

function formatCompactCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return String(n)
}

export function formatSearchMetrics(item: KeywordSearchItem): string {
  const m = item.metrics
  const parts: string[] = []
  if (typeof m.views === 'number' && m.views > 0) parts.push(`${formatCompactCount(m.views)}播`)
  if (typeof m.likes === 'number' && m.likes > 0) parts.push(`♥ ${m.likes}`)
  if (typeof m.stars === 'number' && m.stars > 0) parts.push(`★ ${m.stars}`)
  if (typeof m.points === 'number' && m.points > 0) parts.push(`${m.points} 分`)
  if (typeof m.comments === 'number' && m.comments > 0) parts.push(`${m.comments}评`)
  if (typeof m.favorites === 'number' && m.favorites > 0) parts.push(`${formatCompactCount(m.favorites)}藏`)
  if (typeof m.danmaku === 'number' && m.danmaku > 0) parts.push(`${formatCompactCount(m.danmaku)}弹`)
  return parts.slice(0, 3).join(' · ')
}
