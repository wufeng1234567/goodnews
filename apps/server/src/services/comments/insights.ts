import type {
  CommentInsightDimensionSummary,
  CommentInsightFaqItem,
  CommentInsightScene,
  CommentInsightSnippet,
  CommentInsightSourcePlatform,
  CommentInsightStance,
  CommentInsightsInput,
  CommentInsightsResult,
  CommentInsightTopicIdea
} from '@goodnews/contracts'
import type { CollectedComment } from '../../collectors/types.js'
import type { ContentRepository } from '../../infra/db/repositories/content-repository.js'
import type { CommentService } from './service.js'
import { buildMarkdownBrief } from './insights-brief.js'
import {
  analyzeThreadInsights,
  appendThreadInsightsMarkdown,
  buildDiscussionTopicIdeas,
  classifyDiscussionStance,
  detectInsightScene,
  DISCUSSION_DIMENSIONS
} from './thread-insights.js'
import {
  DEFAULT_PLACEHOLDER_RE,
  normalizeDedupKey,
  tryParseStructuredReviewsPayload,
  type ParsedReviewItem
} from './structured-paste.js'

export type { ParsedReviewItem }

export type CommentInsightsDeps = {
  comments: CommentService
  contents: ContentRepository
  signal?: AbortSignal
}

type DimensionDef = readonly [key: string, label: string, pattern: RegExp]
type FaqBucketDef = readonly [question: string, pattern: RegExp]

type EnrichedComment = ParsedReviewItem & {
  parentId: string | null
  stance: CommentInsightStance
  dimensions: string[]
  score: number
}

const VALID_PLATFORMS = new Set<CommentInsightSourcePlatform>([
  'bilibili', 'douyin', 'xiaohongshu', 'taobao', 'jd', 'pasted', 'other'
])

const DAILY_CARE_CUE_RE =
  /洗衣液|洗护|凝珠|柔顺剂|留香|去渍|表活|酵素|沐浴露|洗发水|帕尼|日化|洁净|低泡/

const METADATA_LINE_RE =
  /^(?:(?:颜色分类|颜色|规格|净含量|香型|套餐类型|尺码|版本|款式|容量|购买规格|已选|型号|分类|包装规格)\s*[:：].*|(?:举报|展开更多|展开|收起|查看更多|查看追评|买家印象|全部评价|追加评价|晒图|有图|回头客|已购|PLUS会员|超级会员|VIP\d*|首评|来自(?:淘宝|天猫|京东|小红书|抖音).*)|IP属地\s*[:：]?.*|\d+(?:\.\d+)?分|\d星)$/i

const PURE_DATE_LINE_RE =
  /^(?:\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?|\d{1,2}[-/.]\d{1,2}(?:\s+[\u4e00-\u9fa5]{2,6})?|(?:刚刚|昨天|前天|\d+\s*(?:分钟|小时|天|周|个月)前)(?:\s+[\u4e00-\u9fa5]{2,6})?)$/

const MASKED_AUTHOR_RE =
  /^(?:[\w\u4e00-\u9fa5]{1,3}\*{2,}[\w\u4e00-\u9fa5]{0,3}|匿名用户|淘宝用户\d*|京东用户\d*)$/

const ACTION_TOKEN =
  '(?:(?:有用|点赞|赞|回复|评论)(?:\\s*[(（]?\\s*\\d+\\s*[)）]?)?|举报|展开更多|展开|收起|分享|收藏)'
const ACTION_LINE_RE = new RegExp(`^${ACTION_TOKEN}(?:[\\s|·/]+${ACTION_TOKEN})*$`)
const LIKE_COUNT_RE = /(?:有用|点赞|赞)\s*[(（]?\s*(\d+)\s*[)）]?/
const REPLY_COUNT_RE = /(?:回复|评论)\s*[(（]?\s*(\d+)\s*[)）]?/

const FOLLOWUP_PREFIX_RE = /^(?:(?:\d+\s*天后|当天|用户|买家)?(?:追评|追加评论|追加评价))\s*[:：]?\s*/
const EXPLICIT_FOLLOWUP_PREFIX_RE =
  /^(?:(?:\d+\s*天后|当天|买家)追评|(?:\d+\s*天后|当天|用户|买家)?(?:追加评论|追加评价))\s*[:：]?\s*/
const MERCHANT_REPLY_PREFIX_RE = /^(?:商家|掌柜|官方|卖家|店铺)回复\s*[:：]\s*/
const REPLY_PREFIX_RE = /^(?:[└↳]\s*)?(?:回复\s*@?[^\s:：]{1,24}\s*[:：]\s*)|^[└↳]\s*/
const LIST_BULLET_RE = /^(?:\d{1,3}[.、]\s+|[-*•]\s+)/

const WATER_FILLER_PART =
  '(?:(?:非常|挺|蛮|还|很|超|太|真)?(?:不错|好|好的|满意|喜欢|可以|行|给力|棒|赞)(?:的|呀|啊|哦|呢|啦|嘛)?|(?:全)?(?:五星)?(?:必须|先|习惯性?)?好评|(?:物流|快递|发货)(?:很|挺|超|非常)?快|(?:宝贝|东西|货)?(?:已)?收到(?:了|货了)?|到货了|还没(?:来得及)?用|先给(?:个)?好评|用后再(?:来)?追评|包装(?:完好|不错|严实)|期待效果|下次再来)'

const WATER_EXACT_RE = new RegExp(
  `^(?:(?:6+|233+|888+|111+|哈+|呵+|嘻+|嘿+|h+|ok|okay|good|nice|nb|牛|牛逼|强|赞|顶|顶顶|绝了|爱了|冲|买了|已买|已拍|下单了|蹲|蹲一个|蹲蹲|插眼|插个眼|mark|m|马住|先马|收藏了?|路过|打卡|沙发|前排|围观|看看|来了|确实|同意|赞同|同感|学习了|感谢分享|谢谢分享|感谢|谢谢|辛苦了|加油)+|${WATER_FILLER_PART}(?:${WATER_FILLER_PART})*)$`,
  'i'
)

const STRONG_QUESTION_RE =
  /[？?]|(?:吗|呢)(?:[？?！!。，,\s]|$)|怎么样|咋样|能洗|能用吗|伤手吗|怎么用|如何用|多少钱|哪里买|哪儿买|会不会|有没有|能不能|可不可以|好不好|值不值|推荐吗|靠谱吗|真假|请问|想问|求问|问下|问一下|适合[吗不么]|(?:适合|孕妇|真丝|羊毛).{0,6}(?:能|可以)(?:用|洗)|(?:适合|孕妇|真丝|羊毛).{0,6}(?:吗|么)(?:[？?！!。，,\s]|$)|(?:可以|能否|能).{0,6}(?:孕妇|真丝|羊毛|宝宝|敏感肌)/

const SOFT_QUESTION_TOPIC_RE = /孕妇|真丝|羊毛|羊绒|适合/

const NEGATED_COMPLAINT_RE =
  /(?:不会|并不|完全不|一点也不|一点不|绝不|没|没有|无|不)(?:刺鼻|太浓|难闻|假滑|发硬|漏液|起球|过敏|烧手|伤手|踩雷|翻车|太稀|坑|失望|退货|缩水|褪色|生锈|卡死|打不开|锁不上|掉漆|开裂|变形|松动|异响|失灵|发烫|死机|充不进电)/g

const HYPOTHETICAL_COMPLAINT_RE =
  /(?:会不会|会|容易|是不是|是否)?(?:刺鼻|太浓|难闻|假滑|冲不干净|洗不掉|洗不干净|发硬|漏液|起球|过敏|烧手|伤手|智商税|踩雷|翻车|太稀|不留香|退货|缩水|褪色|生锈|卡死|打不开|锁不上|掉漆|开裂|变形|松动|异响|失灵|发烫|死机|充不进电)(?:(?:吗|么|呢|呀|啊)?[？?]|(?:吗|么)(?:[！!。，,\s]|$))|(?:会不会|是否会?|容易)(?:刺鼻|假滑|发硬|漏液|起球|过敏|烧手|伤手|褪色|缩水|生锈|卡死|打不开|锁不上|掉漆|开裂|变形|松动|异响|失灵|发烫|死机)/g

const COMPLAINT_RE =
  /刺鼻|太浓|香味太重|味道太冲|难闻|香精味重|化工味|假滑|冲不干净|漂不干净|洗不掉|洗不太掉|去污一般|去渍一般|清洁力一般|清洁一般|去油污一般|洗不干净|发硬|漏液|漏了|洒了|破损|起球|过敏|发痒|红疹|烧手|伤手|蜕皮|脱皮|智商税|踩雷|避雷|不好用|难用|翻车|太稀|稀得像水|像水一样|不留香|没香味|没味道|散味快|一般般|很一般|失望|太坑|好坑|很坑|坑人|坑爹|踩坑|真坑|巨坑|血坑|差评|退货|退款|发错货|少发|漏发|缩水|褪色|掉色|生锈|卡死|打不开|锁不上|太薄|掉漆|开裂|变形|松动|异响|失灵|发烫|死机|充不进电|太贵|不划算|不值|不好闻|不柔顺|不推荐|不温和|拉胯|敷衍|割韭菜|虚假宣传|货不对板|质量差|做工差|售后差|客服差/g

const CONTRAST_NEGATIVE_RE =
  /(?:但是|不过|就是|可惜|唯一缺点|美中不足).{0,14}(?:一般|偏浓|偏贵|差了点|不够|有点滑|有点稀|不太行|不行|弱|偏淡|难冲|费水)/

const NEGATED_PRAISE_RE =
  /(?:不好闻|不好用|不留香|不推荐|不柔顺|不蓬松|不温和|不划算|不实惠|不便宜|洗不干净|冲不干净)|(?:好闻|留香|好用|温和|柔顺|易漂洗|推荐|划算|便宜|实惠|干净|很香)(?:吗|么|呢)?[？?]/g

const PRAISE_RE =
  /好闻|留香|伪体香|清香|淡淡的香|高级香|香味绝|很香|便宜大碗|性价比|实惠|划算|低泡|易漂洗|好冲洗|好漂洗|不假滑|回购|好用|洗得干净|洗得很干净|去渍|去污力强|去油污强|洁净力强|柔顺|蓬松|柔软|不伤手|不烧手|不过敏|温和|不刺鼻|不漏液|推荐|真香|宝藏|种草|闭眼入|囤货|惊艳|超值|良心|靠谱|物超所值|真不错|太棒了|质感好|做工好|颜值高/g

const DAILY_CARE_DIMENSIONS: readonly DimensionDef[] = [
  ['fragrance', '香味与留香', /香味|香型|好闻|留香|伪体香|清香|花香|果香|木质香|樱花|薰衣草|高级香|淡香|浓香|太浓|刺鼻|难闻|香精|味道|很香|不留香|没香味|散味|香调|闻起来/],
  ['cleaning', '清洁与去渍力', /清洁|去污|去渍|去油|油渍|油污|汗渍|血渍|领口|袖口|顽固|洁净|洗得干净|洗不干净|洗不掉|洗不太掉|去不掉|酵素|活性物|表活|发黄|白衣服/],
  ['rinse_feel', '低泡易漂与手感', /低泡|高泡|泡沫|泡泡|易漂洗|漂洗|冲洗|好冲|冲不干净|假滑|滑腻|发硬|柔顺|蓬松|柔软|手感|起球|缩水|粘腻|残留|太稀|稀得像水|浓稠|稠度/],
  ['gentle_safety', '温和不伤手与成分安全', /温和|伤手|烧手|护手|手洗|过敏|敏感肌|发痒|红疹|刺激|孕妇|母婴|婴儿|宝宝|婴幼儿|成分|荧光剂|无磷|蛋白酶|真丝|羊毛|羊绒|内衣|贴身|安全|除菌|抑菌|除螨|弱酸/],
  ['value_price', '性价比与容量机制', /性价比|便宜|实惠|划算|大碗|容量|斤|kg|ml|大瓶|小瓶|活动|赠品|满减|价格|太贵|贵了|超值|囤货|回购|平替|机制|买一送一|百亿补贴|单价|多少钱|值不值/i],
  ['packaging_delivery', '包装密封与物流', /包装|密封|瓶口|泵头|按压|漏液|漏了|洒了|破损|压坏|快递|物流|发货|纸箱|塑封|瓶身|颜值|盖子|发错货|少发|漏发|退货|售后|客服/],
  ['trust_brand', '品牌信任与标准顾虑', /品牌|牌子|正品|真假|防伪|国标|标准|检测|报告|备案|代工|旗舰店|官方|杂牌|没听过|靠谱|智商税|踩雷|避雷|翻车|广告|水军|刷单|宣传|实测|帕尼/]
]

const GENERAL_DIMENSIONS: readonly DimensionDef[] = [
  ['quality_effect', '核心效果与质量', /质量|品质|效果|性能|做工|材质|续航|音质|画质|像素|清晰|流畅|好用|不好用|难用|耐用|坏了|故障|发热|卡顿|掉漆|实用|惊艳|翻车|拉胯|一般般|货不对板/],
  ['experience', '使用体验与细节', /体验|手感|外观|颜值|设计|尺寸|大小|重量|方便|顺手|操作|安装|怎么用|舒服|细节|声音|噪音|屏幕|颜色|气味|味道|贴合|便携|日常/],
  ['value_price', '性价比与价格', /性价比|便宜|实惠|划算|价格|太贵|贵了|多少钱|值不值|超值|平替|优惠|活动|满减|降价|回购|囤货|预算|物超所值/],
  ['service_logistics', '包装物流与售后', /包装|物流|快递|发货|破损|漏发|少发|发错|退货|退款|换货|售后|客服|保修|质保|赠品/],
  ['trust_risk', '信任与避坑顾虑', /正品|真假|品牌|官方|旗舰店|靠谱|智商税|踩雷|避雷|避坑|踩坑|太坑|坑人|水军|刷单|广告|推广|恰饭|夸大|虚假|安全|过敏|适合|推荐吗|真实/]
]

const DAILY_CARE_FAQ_BUCKETS: readonly FaqBucketDef[] = [
  ['孕妇、宝宝或敏感肌可以放心使用吗？会不会伤手？', /孕妇|母婴|婴儿|宝宝|敏感肌|过敏|伤手|烧手|温和|刺激/],
  ['真丝、羊毛等娇贵面料和贴身衣物能洗吗？', /真丝|羊毛|羊绒|蚕丝|羽绒|内衣|贴身|褪色|缩水/],
  ['清洁去渍力怎么样？油渍和领口黄渍能洗干净吗？', /去污|去渍|油渍|油污|汗渍|领口|袖口|洗得干净|洗不干净|能洗|清洁/],
  ['香味浓不浓？实际留香能持续多久？', /香味|留香|好闻|刺鼻|浓|淡|味道|什么香|小时/],
  ['好不好漂洗？机洗和手洗用量怎么控制？', /漂洗|假滑|泡沫|低泡|怎么用|如何用|用量|机洗|手洗/],
  ['价格和渠道怎么买更划算？是不是正品？', /多少钱|哪里买|哪儿买|怎么买|划算|性价比|活动|正品|真假|靠谱|链接/]
]

const GENERAL_FAQ_BUCKETS: readonly FaqBucketDef[] = [
  ['实际效果和质量怎么样？值不值得入手？', /怎么样|好用吗|值不值|推荐吗|效果|质量|靠谱吗/],
  ['适合什么人群或使用场景？上手难不难？', /适合|怎么用|如何用|场景|人群|尺寸|型号|新手/],
  ['有没有常见缺陷或需要避坑的地方？', /会不会|缺点|避坑|踩雷|过敏|故障|问题|翻车/],
  ['价格多少？在哪个渠道买更划算且保真？', /多少钱|哪里买|哪儿买|真假|正品|链接|价格|划算|优惠/]
]

function normalizePlatform(
  raw: string | undefined,
  fallback: CommentInsightSourcePlatform = 'other'
): CommentInsightSourcePlatform {
  return raw && VALID_PLATFORMS.has(raw as CommentInsightSourcePlatform)
    ? (raw as CommentInsightSourcePlatform)
    : fallback
}

function truncateQuote(text: string, maxLen = 120): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean
}

export function parsePastedReviewsText(rawText: string): ParsedReviewItem[] {
  const structured = tryParseStructuredReviewsPayload(rawText)
  if (structured && structured.length > 0) return structured

  const lines = rawText.replace(/\r\n?/g, '\n').split('\n')
  const items: ParsedReviewItem[] = []
  const seenKeys = new Set<string>()
  let pendingAuthor: string | null = null
  let lastRootId: string | null = null

  for (const rawLine of lines) {
    const line = rawLine.replace(/\u200b/g, '').trim()
    if (!line) {
      pendingAuthor = null
      lastRootId = null
      continue
    }
    if (ACTION_LINE_RE.test(line)) {
      const last = items[items.length - 1]
      if (last) {
        last.likeCount = Math.max(last.likeCount, Number(line.match(LIKE_COUNT_RE)?.[1] ?? 0))
        last.replyCount = Math.max(last.replyCount, Number(line.match(REPLY_COUNT_RE)?.[1] ?? 0))
      }
      continue
    }
    if (MASKED_AUTHOR_RE.test(line)) {
      pendingAuthor = line
      continue
    }
    if (
      METADATA_LINE_RE.test(line) ||
      PURE_DATE_LINE_RE.test(line) ||
      (/^\d+$/.test(line) && !/^(?:6{3,}|233+|8{3,}|1{3,})$/.test(line))
    ) {
      continue
    }

    let isReply = false
    let isFollowUp = false
    let forcedAuthor: string | null = null
    let cleaned = line.replace(LIST_BULLET_RE, '').trim()
    if (FOLLOWUP_PREFIX_RE.test(cleaned)) {
      const explicitFollowUp = EXPLICIT_FOLLOWUP_PREFIX_RE.test(cleaned)
      const body = cleaned.replace(FOLLOWUP_PREFIX_RE, '').trim()
      if (!body || DEFAULT_PLACEHOLDER_RE.test(body)) continue
      cleaned = explicitFollowUp ? `[追评] ${body}` : body
      isFollowUp = true
      if (lastRootId !== null && !pendingAuthor) isReply = true
    } else if (MERCHANT_REPLY_PREFIX_RE.test(cleaned)) {
      cleaned = `[商家回复] ${cleaned.replace(MERCHANT_REPLY_PREFIX_RE, '').trim()}`
      forcedAuthor = '商家回复'
      isReply = lastRootId !== null
    } else if (REPLY_PREFIX_RE.test(cleaned)) {
      cleaned = cleaned.replace(REPLY_PREFIX_RE, '').trim()
      isReply = true
    }

    if (!cleaned || DEFAULT_PLACEHOLDER_RE.test(cleaned)) continue
    const dedupKey = normalizeDedupKey(cleaned)
    if (!dedupKey || seenKeys.has(dedupKey)) continue
    seenKeys.add(dedupKey)

    const id = `paste-${items.length + 1}`
    if (!isReply) lastRootId = id
    items.push({
      id,
      parentId: isReply ? lastRootId : null,
      text: cleaned,
      author: forcedAuthor ?? pendingAuthor,
      likeCount: 0,
      replyCount: 0,
      isReply,
      ...(isFollowUp ? { isFollowUp: true } : {})
    })
    pendingAuthor = null
  }
  return items
}

function isWaterComment(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true
  // 纯外链推广（如 UP 主置顶带货链接）不含有效评论语义，自动折叠
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true
  const core = trimmed.replace(/[\s\p{P}\p{S}]+/gu, '')
  if (core.length === 0) return true
  if (/[？?]/.test(trimmed)) return false
  return core.length <= 1 || WATER_EXACT_RE.test(core)
}

function classifyStance(text: string, category: 'daily_care' | 'general' = 'general'): CommentInsightStance {
  const forComplaint = text
    .replace(NEGATED_COMPLAINT_RE, ' ')
    .replace(HYPOTHETICAL_COMPLAINT_RE, ' ')
  const complaintHits =
    (forComplaint.match(COMPLAINT_RE)?.length ?? 0) + (CONTRAST_NEGATIVE_RE.test(forComplaint) ? 1 : 0)
  const praiseHits = text.replace(NEGATED_PRAISE_RE, ' ').match(PRAISE_RE)?.length ?? 0
  const hasStrongQuestion = STRONG_QUESTION_RE.test(text)
  const hasSoftQuestionOnly =
    category === 'daily_care' &&
    !hasStrongQuestion &&
    complaintHits === 0 &&
    praiseHits === 0 &&
    SOFT_QUESTION_TOPIC_RE.test(text)

  if (complaintHits > 0) return 'complaint'
  if (hasStrongQuestion || hasSoftQuestionOnly) return 'question'
  return praiseHits > 0 ? 'praise' : 'neutral'
}

function computeSignalScore(item: ParsedReviewItem, dimensions: string[]): number {
  const len = item.text.length
  const engagement =
    Math.log1p(Math.max(0, item.likeCount)) * 14 + Math.log1p(Math.max(0, item.replyCount)) * 10
  const density = Math.min(len, 140) * 0.18 - (len < 8 ? 5 : 0) + dimensions.length * 6
  const detailBonus = /\d|领口|袖口|油渍|敏感肌|真丝|羊毛|回购|对比|平替|但是|追评/.test(item.text) ? 5 : 0
  return engagement + density + detailBonus
}

function toSnippet(item: EnrichedComment): CommentInsightSnippet {
  return {
    id: item.id,
    text: item.text,
    author: item.author,
    ...(item.authorUid ? { authorUid: item.authorUid } : {}),
    ...(item.ipLocation ? { ipLocation: item.ipLocation } : {}),
    likeCount: item.likeCount,
    replyCount: item.replyCount,
    stance: item.stance,
    dimensions: item.dimensions,
    ...(item.isReply ? { isReply: true } : {}),
    ...(item.parentId ? { parentId: item.parentId } : {})
  }
}

function buildDimensionSummaries(enriched: EnrichedComment[], defs: readonly DimensionDef[]): CommentInsightDimensionSummary[] {
  const summaries: CommentInsightDimensionSummary[] = []
  for (const [key, label] of defs) {
    const matched = enriched.filter((c) => c.dimensions.includes(key))
    if (matched.length === 0) continue
    const sorted = [...matched].sort((a, b) => b.score - a.score)
    const sampleQuotes: string[] = []
    const seen = new Set<string>()
    const addQuote = (c: EnrichedComment | undefined) => {
      if (!c || sampleQuotes.length >= 3) return
      const q = truncateQuote(c.text, 110)
      if (!seen.has(q)) { seen.add(q); sampleQuotes.push(q) }
    }
    addQuote(sorted.find((c) => c.stance === 'complaint'))
    addQuote(sorted.find((c) => c.stance === 'praise'))
    addQuote(sorted.find((c) => c.stance === 'question'))
    for (const c of sorted) addQuote(c)
    summaries.push({
      key, label, totalHits: matched.length, sampleQuotes,
      praiseCount: matched.filter((c) => c.stance === 'praise').length,
      complaintCount: matched.filter((c) => c.stance === 'complaint').length,
      questionCount: matched.filter((c) => c.stance === 'question').length
    })
  }
  return summaries.sort((a, b) => b.totalHits - a.totalHits || b.complaintCount - a.complaintCount)
}

function buildFaqItems(
  enriched: EnrichedComment[],
  category: 'daily_care' | 'general',
  scene: CommentInsightScene = 'commerce'
): CommentInsightFaqItem[] {
  const questionPool = enriched
    .filter((c) => c.stance === 'question' || STRONG_QUESTION_RE.test(c.text))
    .sort((a, b) => b.score - a.score)
  if (questionPool.length === 0) return []
  const buckets =
    scene === 'discussion'
      ? []
      : category === 'daily_care'
        ? DAILY_CARE_FAQ_BUCKETS
        : GENERAL_FAQ_BUCKETS
  const grouped = new Map<string, CommentInsightFaqItem & { topScore: number }>()
  for (const item of questionPool) {
    const matched = buckets.find(([, re]) => re.test(item.text))
    const question = matched ? matched[0] : truncateQuote(item.text.replace(/[。！!]+$/, ''), 44).replace(/[？?]?$/, '？')
    const existing = grouped.get(question)
    if (existing) {
      existing.frequency += 1
      if (item.score > existing.topScore) { existing.topScore = item.score; existing.sampleComment = truncateQuote(item.text, 120) }
    } else {
      grouped.set(question, { question, frequency: 1, sampleComment: truncateQuote(item.text, 120), topScore: item.score })
    }
  }
  return [...grouped.values()]
    .sort((a, b) => b.frequency - a.frequency || b.topScore - a.topScore)
    .slice(0, 6)
    .map(({ question, frequency, sampleComment }) => ({ question, frequency, sampleComment }))
}

function buildTopicIdeas(params: {
  subject: string
  category: 'daily_care' | 'general'
  scene: CommentInsightScene
  dimensions: CommentInsightDimensionSummary[]
  faqItems: CommentInsightFaqItem[]
  stats: CommentInsightsResult['stats']
  threadDebates?: CommentInsightsResult['threadDebates']
}): CommentInsightTopicIdea[] {
  const { subject, category, scene, dimensions, faqItems, stats, threadDebates } = params
  if (scene === 'discussion') {
    return buildDiscussionTopicIdeas({ subject, dimensions, faqItems, stats, threadDebates })
  }
  const ideas: CommentInsightTopicIdea[] = []
  const byKey = new Map(dimensions.map((d) => [d.key, d]))
  const push = (angle: string, hookTitle: string, targetPain: string, evidenceCount: number) => {
    if (ideas.length < 5 && !ideas.some((i) => i.angle === angle)) {
      ideas.push({ angle, hookTitle, targetPain, evidenceCount })
    }
  }

  const topComplaint = [...dimensions]
    .filter((d) => d.complaintCount > 0)
    .sort((a, b) => b.complaintCount - a.complaintCount)[0]
  const topPraise = [...dimensions]
    .filter((d) => d.praiseCount > 0)
    .sort((a, b) => b.praiseCount - a.praiseCount)[0]

  if (category === 'daily_care') {
    const [frag, clean, rinse, gentle, value, pack] = [
      byKey.get('fragrance'),
      byKey.get('cleaning'),
      byKey.get('rinse_feel'),
      byKey.get('gentle_safety'),
      byKey.get('value_price'),
      byKey.get('packaging_delivery')
    ]
    const candidates: Array<[boolean, string, string, string, number]> = [
      [Boolean(clean?.complaintCount), '反差去渍实测', `都夸${subject}好闻，油渍领口真洗得干净吗？3种顽固污渍一镜到底实测`, '直击评论区「香味在线但去渍力存疑」核心槽点', (clean?.complaintCount ?? 0) + (frag?.praiseCount ?? 0)],
      [Boolean(rinse?.complaintCount), '低泡易漂排雷', `${subject}到底假不假滑？对比普通款漂洗2遍泡沫与手感实拍`, '正面回应「假滑难冲洗/洗完发硬」高频差评', rinse?.totalHits ?? 0],
      [Boolean(frag?.complaintCount), '两极香评实测', `有人夸伪体香有人嫌太浓？${subject}湿洗到干透48小时香调变化记录`, '化解香味评价分化，给出不同嗅觉偏好的选香与用量建议', frag?.totalHits ?? 0],
      [Boolean(gentle && (gentle.questionCount || gentle.complaintCount)), '成分安全与面料红黑榜', `敏感肌/孕妇和真丝能用${subject}吗？配料拆解+手洗温和度实测`, '解答皮肤刺激与娇贵面料洗护顾虑，降低错用差评', gentle?.totalHits ?? 0],
      [(frag?.praiseCount ?? 0) + (value?.praiseCount ?? 0) > 0, '大牌平替盲测', `评论区狂夸的${subject}，和百元大牌香氛洗护同台盲测谁更值？`, '放大「高性价比+好闻留香」口碑优势，承接平替对比流量', (frag?.praiseCount ?? 0) + (value?.praiseCount ?? 0)],
      [Boolean(pack?.complaintCount), '包装密封与验货攻略', `网购${subject}怕漏液翻车？开箱倒置测试+瓶口密封改进实拍`, '回应快递漏液槽点，展示打包防护与透明售后政策', pack?.totalHits ?? 0]
    ]
    for (const [cond, angle, title, pain, count] of candidates) if (cond) push(angle, title, pain, count)
  } else {
    if (topComplaint) {
      push('痛点实测排雷', `扒完${stats.effectiveCount}条真实评价：${subject}被吐槽最多的「${topComplaint.label}」实测避坑`, `正面验证并拆解「${topComplaint.label}」高频负面反馈`, topComplaint.complaintCount)
    }
    if (topPraise) {
      push('卖点横向对比', `为什么大家都在夸${subject}的「${topPraise.label}」？同价位竞品实测值不值`, `放大评论区真实好评点「${topPraise.label}」，辅助横向选购决策`, topPraise.praiseCount)
    }
  }

  if (faqItems.length > 0) {
    push(
      '评论区高频答疑',
      `翻遍评论区！关于${subject}问得最多的${Math.min(faqItems.length, 5)}个问题一次说清`,
      `集中回应「${faqItems[0]?.question ?? '高频疑问'}」等转化顾虑，适合做置顶问答`,
      Math.max(stats.questionCount, faqItems.reduce((s, f) => s + f.frequency, 0))
    )
  }
  if (ideas.length < 3 && topComplaint) {
    push('差评复盘改进', `不藏着掖着：把${subject}的真实差评摆上台面，哪些能避免、哪些确实是短板`, `以坦诚复盘化解「${topComplaint.label}」信任阻力`, stats.complaintCount)
  }
  if (ideas.length < 3) {
    push('人群红黑榜劝退', `谁买${subject}会真香、谁千万别跟风？看完真实口碑不花冤枉钱`, '帮不同预算与需求人群提前筛选，提升好评率与复购率', Math.max(1, stats.praiseCount + stats.complaintCount))
  }
  if (ideas.length < 3) {
    push('真实使用场景实拍', `不吹不黑：${subject}连续使用7天真实反馈与避坑细节清单`, '用第一视角实拍建立客观信任感，回应观望人群顾虑', Math.max(1, stats.effectiveCount))
  }
  return ideas
}

function buildComplianceReminders(
  corpus: string,
  category: 'daily_care' | 'general',
  scene: CommentInsightScene = 'commerce'
): string[] {
  if (scene === 'discussion') return []
  const reminders: string[] = []
  if (/(?:除菌|抑菌|杀菌|除螨).{0,12}99%|99%\s*(?:有效|除菌|抑菌|杀菌|除螨)|除菌|抑菌|杀菌|除螨|抗螨|144小时|72小时|48小时|99\.9%|留香\d+/.test(corpus)) {
    reminders.push('量化/功效宣称提示：内容涉及除菌、抑菌、除螨或量化留香时长（如 99.9%、144小时），宣推引用时务必标注「特定实验室测试条件及菌种」星号说明并保留检测报告依据。')
  }
  const adCorpus = corpus.replace(/第(?:一次|一天|一时|一回|一眼|一批|一个|一步|一遍)/g, ' ')
  if (/第一|最好|最强|最香|极致|顶级|国家级|万能|根治|治愈|医用|药用|消炎|治疗|零刺激|100%安全/.test(adCorpus)) {
    reminders.push('广告法红线提示：检测到极限词或医疗宣称词（如「第一/最/根治/医用」），发布笔记、短视频或详情页前请替换为客观体验表述，避免违规限流与处罚。')
  }
  if (/碾压|吊打|完爆|智商税|三无|假货/.test(corpus)) {
    reminders.push('竞品对比合规提示：评论含拉踩或情绪化字眼，做横向测评时请采用同标准实测数据，避免点名贬损引发商誉投诉。')
  }
  if (category === 'daily_care') {
    reminders.push('日化洗护安全提示：含蛋白酶或偏碱性洗护产品不宜直接浸泡真丝、羊毛等蛋白纤维衣物，建议在宣推与评论区置顶 FAQ 中明确标注适用面料。')
    if (/孕妇|母婴|婴儿|宝宝|敏感肌/.test(corpus)) {
      reminders.push('敏感人群宣称提示：评论提及孕妇/宝宝/敏感肌适用问题，如未持有对应安全检测或备案凭证，切勿在宣推中承诺「零过敏」或「母婴专用」。')
    }
  }
  return reminders
}

function flattenCollectedComments(comments: CollectedComment[], includeReplies: boolean): ParsedReviewItem[] {
  const flat: ParsedReviewItem[] = []
  const seen = new Set<string>()
  const visit = (item: CollectedComment, inheritedParentId: string | null) => {
    const parentId = item.parentPlatformCommentId ?? inheritedParentId
    const isReply = Boolean(parentId)
    if ((!includeReplies && isReply) || seen.has(item.platformCommentId)) return
    seen.add(item.platformCommentId)
    flat.push({
      id: item.platformCommentId,
      parentId,
      text: item.text,
      author: item.authorName ?? null,
      ...(item.authorUid ? { authorUid: item.authorUid } : {}),
      ...(item.ipLocation ? { ipLocation: item.ipLocation } : {}),
      likeCount: item.likeCount,
      replyCount: item.replyCount,
      isReply
    })
    if (includeReplies) for (const reply of item.replies) visit(reply, item.platformCommentId)
  }
  for (const c of comments) visit(c, null)
  return flat
}

export async function analyzeCommentInsights(
  input: CommentInsightsInput,
  deps: CommentInsightsDeps
): Promise<CommentInsightsResult> {
  if (!input.contentId && !input.url && !input.rawText) {
    throw Object.assign(new Error('请至少提供 contentId、url 或 rawText 之一'), { statusCode: 400 })
  }

  const warnings: string[] = []
  const includeReplies = input.includeReplies ?? true
  if (input.contentId && !input.forceRefresh) {
    const cachedDetail = deps.contents.getRecordDetail(input.contentId)
    const cached = cachedDetail?.insights
    if (cached && cachedDetail) {
      const reqProduct = input.productName?.trim() || null
      const reqCat = input.category ?? 'auto'
      const reqScene = input.sceneOverride ?? 'auto'
      const countOk = includeReplies
        ? cached.stats.totalRaw === cachedDetail.record.commentCount
        : cachedDetail.record.replyCount === 0 && cached.stats.totalRaw === cachedDetail.record.commentCount
      if (
        countOk &&
        (reqProduct === null || cached.source.productName === reqProduct) &&
        (reqCat === 'auto' || cached.source.category === reqCat) &&
        (reqScene === 'auto' || cached.source.scene === reqScene)
      ) {
        return cached
      }
    }
  }
  let mode: CommentInsightsResult['source']['mode']
  let platform: CommentInsightSourcePlatform
  let title: string
  let url: string | null = null
  let author: string | null = null
  let contentId: string | null = null
  let rawItems: ParsedReviewItem[] = []

  if (input.contentId) {
    mode = 'content_id'
    const stored = deps.contents.getContent(input.contentId)
    if (!stored) throw Object.assign(new Error('未找到对应的已采集内容'), { statusCode: 404 })
    platform = normalizePlatform(stored.platform, input.sourcePlatform ?? 'other')
    title = stored.title || input.productName || '已采集内容评论'
    url = stored.url || null
    author = stored.author ?? null
    contentId = stored.id
    rawItems = deps.contents
      .listComments(stored.id, input.maxComments ?? 2000)
      .filter((c) => includeReplies || !c.parentPlatformCommentId)
      .map((c) => ({
        id: c.platformCommentId || c.id,
        parentId: c.parentPlatformCommentId ?? null,
        text: c.text,
        author: c.authorName ?? null,
        ...(c.authorUid ? { authorUid: c.authorUid } : {}),
        ...(c.ipLocation ? { ipLocation: c.ipLocation } : {}),
        likeCount: c.likeCount,
        replyCount: c.replyCount,
        isReply: Boolean(c.parentPlatformCommentId)
      }))
    if (rawItems.length === 0) warnings.push('该内容暂无本地评论记录')
  } else if (input.url) {
    mode = 'url_collect'
    const fetched = await deps.comments.fetchPreview({
      url: input.url, maxComments: input.maxComments ?? 200, includeReplies,
      ...(input.sortMode ? { sortMode: input.sortMode } : {}),
      ...(input.ecomMode ? { ecomMode: input.ecomMode } : {}),
      ...(input.reviewFilter ? { reviewFilter: input.reviewFilter } : {}),
      ...(input.maxParentPages !== undefined ? { maxParentPages: input.maxParentPages } : {}),
      ...(input.maxReplyRoots !== undefined ? { maxReplyRoots: input.maxReplyRoots } : {}),
      ...(input.maxReplyPagesPerRoot !== undefined ? { maxReplyPagesPerRoot: input.maxReplyPagesPerRoot } : {})
    }, deps.signal)
    platform = normalizePlatform(fetched.content.platform, input.sourcePlatform ?? 'other')
    title = fetched.content.title || input.productName || input.url
    url = fetched.content.url || input.url
    author = fetched.content.author ?? null
    contentId = fetched.localContentId
    warnings.push(...fetched.warnings)
    rawItems = flattenCollectedComments(fetched.comments, includeReplies)
  } else {
    mode = 'pasted_text'
    platform = input.sourcePlatform ?? 'pasted'
    title = input.productName ? `${input.productName} 评论口碑分析` : '粘贴评价口碑分析'
    rawItems = parsePastedReviewsText(input.rawText ?? '')
    if (rawItems.length === 0) {
      warnings.push('未从粘贴文本中识别出有效评价，请检查是否仅包含默认占位或元数据行')
    }
  }

  const effectiveRaw: ParsedReviewItem[] = []
  let collapsedWaterCount = 0
  for (const item of rawItems) {
    if (isWaterComment(item.text)) collapsedWaterCount += 1
    else effectiveRaw.push(item)
  }

  const headerCue = DAILY_CARE_CUE_RE.test(`${input.productName ?? ''}\n${title}`)
  const bodyCareHits = effectiveRaw.reduce((acc, c) => acc + (DAILY_CARE_CUE_RE.test(c.text) ? 1 : 0), 0)
  const autoDailyCare =
    headerCue ||
    (effectiveRaw.length > 0 &&
      bodyCareHits >= 3 &&
      (bodyCareHits / effectiveRaw.length >= 0.1 || bodyCareHits >= 4))
  const requestedCategory = input.category ?? 'auto'
  const category: 'daily_care' | 'general' =
    requestedCategory === 'auto' ? (autoDailyCare ? 'daily_care' : 'general') : requestedCategory

  const detectedScene = detectInsightScene({
    mode,
    platform,
    category,
    productName: input.productName,
    title,
    texts: effectiveRaw.map((c) => c.text)
  })
  const scene: CommentInsightScene =
    input.sceneOverride && input.sceneOverride !== 'auto' ? input.sceneOverride : detectedScene

  const dimensionDefs =
    category === 'daily_care'
      ? DAILY_CARE_DIMENSIONS
      : scene === 'discussion'
        ? DISCUSSION_DIMENSIONS
        : GENERAL_DIMENSIONS
  const enriched: EnrichedComment[] = effectiveRaw.map((item) => {
    const stance =
      scene === 'discussion'
        ? classifyDiscussionStance(item.text, STRONG_QUESTION_RE.test(item.text))
        : classifyStance(item.text, category)
    const dimensions = dimensionDefs.filter(([, , re]) => re.test(item.text)).map(([key]) => key)
    return { ...item, parentId: item.parentId ?? null, stance, dimensions, score: computeSignalScore(item, dimensions) }
  })

  const byStance = (s: CommentInsightStance) =>
    enriched.filter((c) => c.stance === s).sort((a, b) => b.score - a.score)
  const [praises, complaints, questions] = [byStance('praise'), byStance('complaint'), byStance('question')]

  const stats: CommentInsightsResult['stats'] = {
    totalRaw: rawItems.length,
    effectiveCount: enriched.length,
    collapsedWaterCount,
    praiseCount: praises.length,
    complaintCount: complaints.length,
    questionCount: questions.length,
    neutralCount: enriched.length - praises.length - complaints.length - questions.length
  }
  const dimensions = buildDimensionSummaries(enriched, dimensionDefs)
  const faqItems = buildFaqItems(enriched, category, scene)
  const threadInsights = analyzeThreadInsights(enriched, stats, rawItems, scene)
  const productName = input.productName?.trim() || null
  const cleanTitle =
    title && !/^https?:\/\//i.test(title) && !/^(?:已采集内容评论|粘贴评价口碑分析)$/.test(title)
      ? `「${truncateQuote(title, 18)}」`
      : '该话题'
  const subject =
    productName ||
    (category === 'daily_care' ? '这款洗护' : scene === 'commerce' ? '这款产品' : cleanTitle)
  const topicIdeas = buildTopicIdeas({
    subject,
    category,
    scene,
    dimensions,
    faqItems,
    stats,
    threadDebates: threadInsights.threadDebates
  })
  const complianceReminders = buildComplianceReminders(
    [productName ?? '', title, ...effectiveRaw.map((c) => c.text)].join('\n'),
    category,
    scene
  )
  const base: Omit<CommentInsightsResult, 'markdownBrief'> = {
    ok: true,
    source: { mode, platform, title, url, author, contentId, productName, category, scene },
    stats,
    dimensions,
    topPraises: praises.slice(0, 8).map(toSnippet),
    topComplaints: complaints.slice(0, 8).map(toSnippet),
    topQuestions: questions.slice(0, 8).map(toSnippet),
    faqItems,
    topicIdeas,
    complianceReminders,
    warnings,
    generatedAt: new Date().toISOString(),
    ...threadInsights
  }
  const finalResult: CommentInsightsResult = {
    ...base,
    markdownBrief: appendThreadInsightsMarkdown(buildMarkdownBrief(base), threadInsights, scene)
  }
  if (contentId && rawItems.length > 0) {
    deps.contents.saveInsights(contentId, finalResult)
  }
  return finalResult
}
