import type {
  KeywordSearchFocusPreset,
  KeywordSearchIntent,
  KeywordSearchPlan,
  KeywordSearchScope
} from '@goodnews/contracts'
import { extractJson } from '../diagnosis/parser.js'
import type { LlmClient } from '../llm/client.js'

const PLAN_TIMEOUT_MS = 8_000

const DEALS_RE =
  /羊毛|白嫖|免费|低价|便宜|跨区|改区|换区|学生认证|教育认证|会员|优惠|折扣|免费领|免费试用|0元|0刀|土耳其|尼日利亚|日区|印度|巴基斯坦|合租|promo|cheap|student|discount|deal|\bfree\b/i

const EXPLICIT_DEAL_CUE_RE =
  /羊毛|白嫖|免费|低价|便宜|学生|教育|会员|优惠|折扣|免费领|免费试用|合租|0元|0刀|promo|cheap|student|discount|deal|\bfree\b/i

const TROUBLESHOOT_CUE_RE =
  /\b(?:400|401|403|404|408|409|422|429|500|502|503|504)\b|报错|错误|异常|失败|失效|无法|循环|卡死|扫码|二维码|\berror\b|\bfail(?:ed)?\b|\bissue\b|\bbug\b|\bloop\b/i

const LEARN_CUE_RE =
  /(?:^|[\s,，、/+|])学(?![生校院历位科术界者期年分费籍])|想学|自学|初学|系统学|学习|入门|教程|路线图|路线|从零|零基础|最佳实践|书单|推荐书|公开课|课程|实战项目|怎么学|如何学|上手|进阶|\broadmap\b|\btutorials?\b|\bcourses?\b|\blearn(?:ing)?\b|\bgetting\s+started\b|\bbest\s+resources?\b|\bcookbook\b|\bhandbook\b|\bcrash\s+course\b|\bfrom\s+scratch\b|\bawesome\b/i

const LEARN_MODIFIER_TOKEN_RE =
  /^(?:learn|learning|roadmap|tutorials?|courses?|handbook|cookbook|awesome|resources?|best|practices?|getting|started|crash|from|scratch|books?|guide|guides|beginner|beginners|advanced|how|to|for|with|the|in|of|on|a|an|学|想学|自学|初学|系统学|学习|入门|教程|路线图?|学习路线|从零|零基础|最佳实践|书单|推荐书|公开课|课程|实战项目?|怎么学|如何学|上手|进阶|推荐|避坑|资料|资源|语言)$/i

const VENDOR_NEWS_RE =
  /deepseek|通义|千问|qwen|豆包|火山引擎|智谱|glm|kimi|月之暗面|minimax|混元|元宝|文心|国产大模型|国内厂商/i

const BRAND_RULES: Array<{ pattern: RegExp; en: string; zh: string; domestic?: boolean }> = [
  { pattern: /antigravity|反重力/i, en: 'Antigravity', zh: 'Antigravity' },
  { pattern: /google\s*ai\s*pro|ai\s*pro|gemini\s*advanced/i, en: '"Google AI Pro"', zh: 'Google AI Pro' },
  { pattern: /gemini|谷歌|google/i, en: 'Gemini', zh: 'Gemini' },
  { pattern: /openai|chatgpt|gpt/i, en: '"ChatGPT Plus"', zh: 'ChatGPT Plus' },
  { pattern: /claude|anthropic/i, en: 'Claude', zh: 'Claude' },
  { pattern: /cursor/i, en: 'Cursor', zh: 'Cursor' },
  { pattern: /grok|xai/i, en: 'Grok', zh: 'Grok' },
  { pattern: /deepseek|深度求索/i, en: 'DeepSeek', zh: 'DeepSeek', domestic: true },
  { pattern: /通义|千问|qwen/i, en: 'Qwen', zh: '通义千问', domestic: true },
  { pattern: /豆包|火山/i, en: 'Doubao', zh: '豆包', domestic: true },
  { pattern: /智谱|glm/i, en: 'Zhipu GLM', zh: '智谱', domestic: true },
  { pattern: /kimi|月之暗面/i, en: 'Kimi', zh: 'Kimi', domestic: true },
  { pattern: /minimax|海螺/i, en: 'MiniMax', zh: 'MiniMax', domestic: true },
  { pattern: /混元|元宝/i, en: 'Hunyuan', zh: '腾讯元宝', domestic: true },
  { pattern: /文心|百度/i, en: 'ERNIE', zh: '文心一言', domestic: true },
  { pattern: /硅基流动|siliconflow/i, en: 'SiliconFlow', zh: '硅基流动', domestic: true },
  { pattern: /华为云|码道|codearts/i, en: 'CodeArts', zh: '华为云码道', domestic: true }
]

const TOKEN_SYNONYMS: Array<[RegExp, string[]]> = [
  [/^(?:antigravity|反重力)$/i, ['antigravity', '反重力']],
  [/^(?:码道|华为云码道|codearts)$/i, ['码道', '华为云', 'codearts']],
  [/^(?:硅基流动|siliconflow)$/i, ['硅基流动', 'siliconflow']],
  [/^(?:免费|白嫖|零元|0元|免费领|免费试用)$/, ['免费', 'free', '白嫖', '不花一分钱', '不要钱', '零成本', '不收费', '限免', '白送', '赠送', '试用', '零元', '0元', '0刀', '羊毛', '大羊毛', '港币', '日元', '元/月', '年卡', '月付', '折扣', '优惠', 'promo', 'trial']],
  [/^free$/i, ['free', '免费', '白嫖', '不花一分钱', '限免', 'trial', '羊毛', '0元', '0刀', '优惠']],
  [/^(?:额度|配额|用量|次数)$/, ['额度', '配额', '用量', '次数', 'quota', 'credit', 'credits', 'allowance', 'free tier', 'freellm']],
  [/^(?:低价|便宜|优惠|折扣|羊毛)$/, ['低价', '便宜', '优惠', '折扣', '羊毛', '大羊毛', '港币', '日元', '元/月', '年卡', '月付', 'cheap', 'discount', 'promo', 'deal', 'save']],
  [/^(?:cheap|deal|promo|discount)$/i, ['cheap', 'deal', 'promo', 'discount', '低价', '优惠', '折扣', '羊毛', '港币', '日元']],
  [/^(?:学生|教育|认证|学生认证|教育认证)$/, ['学生', '教育', '认证', 'sheerid', 'student', 'edu', 'verification']],
  [/^(?:学生免费)$/, ['学生', '免费', 'student', 'sheerid', 'edu', 'free']],
  [/^(?:student|edu|verification)$/i, ['student', 'edu', 'verification', 'sheerid', '学生', '教育', '认证']],
  [/^(?:地区限制|区域限制|锁区|地区|国家)$/, ['地区限制', '区域限制', '锁区', '不支持', '地区', '国家', '香港', '港澳', 'region', 'country', 'countries', 'eligible', 'eligibility']],
  [/^(?:跨区|改区|换区)$/, ['跨区', '改区', '换区', '日区', '土耳其', '尼日利亚', '印度', 'region', 'turkey', 'japan', 'india']],
  [/^(?:会员|订阅)$/, ['会员', '订阅', 'pro', 'plus', 'ultra', 'subscription', 'membership']],
  [/^(?:拼车|合租|共享账号)$/, ['拼车', '合租', '车队', '发车', '上车', 'shared account', 'account sharing', 'shared plus', 'shared workspace']],
  [/^(?:封号|被封|封禁|踢出)$/, ['封号', '被封', '封禁', '风控', '踢出', '掉号', 'ban', 'banned', 'suspended', 'deactivated', 'revoked']],
  [/^(?:降智|变笨|缩水|掺水)$/, ['降智', '变笨', '缩水', '掺水', 'nerf', 'nerfed', 'degraded', 'lobotomized', 'downgrade']],
  [/^(?:限流|频率限制|额度上限|429)$/, ['429', '限流', '频率限制', '额度上限', 'rate limit', 'rate-limit', 'ratelimit', 'quota', 'throttled', 'cooldown']],
  [/^rate$/i, ['rate limit', 'rate-limit', 'ratelimit', '429', '限流']],
  [/^(?:扫码|二维码|qr|qrcode)$/i, ['扫码', '二维码', 'qr', 'qrcode', 'scan']],
  [/^(?:报错|错误|异常|error)$/i, ['报错', '错误', '异常', '失败', 'error', 'errors', 'failed', 'issue', 'bug']],
  [/^(?:热门(?:项目|仓库)?|热榜|趋势|飙升榜?|trending)$/i, ['trending', '热门', '热门项目', '热榜', '趋势', '飙升']],
  [/^(?:生图|画图|绘图|图片)$/, ['生图', '画图', '图像', '图片', 'image', 'imagen', 'nano banana']],
  [/^api$/i, ['api', 'key', 'quota', '额度', 'token']],
  [/^(?:入门|零基础|从零|上手|新手)$/, ['入门', '零基础', '从零', '上手', '新手', 'learn', 'learning', 'getting started', 'beginner', 'tutorial', 'guide', 'book', 'handbook', 'docs', 'documentation']],
  [/^(?:教程|学习|怎么学|如何学|进阶)$/, ['教程', '学习', '进阶', '指南', '实战', 'tutorial', 'learn', 'learning', 'guide', 'course', 'book', 'handbook', 'cookbook', 'docs', 'documentation', 'resources']],
  [/^(?:路线|路线图|学习路线)$/, ['路线', '路线图', '学习路线', 'roadmap', 'curriculum', 'awesome', 'guide', 'resources']],
  [/^(?:最佳实践|避坑)$/, ['最佳实践', '避坑', 'best practices', 'cookbook', 'handbook', 'patterns', 'guide']],
  [/^(?:书单|推荐书|书籍)$/, ['书单', '推荐书', '书籍', 'book', 'books', 'handbook', 'textbook', 'resources']],
  [/^(?:公开课|课程)$/, ['公开课', '课程', 'course', 'courses', 'lecture', 'lectures', 'crash course']],
  [/^(?:实战项目|实战)$/, ['实战项目', '实战', 'project', 'projects', 'from scratch', 'hands-on', 'awesome']],
  [/^(?:roadmap|tutorials?|learn(?:ing)?|courses?|handbook|cookbook|awesome)$/i, ['roadmap', 'tutorial', 'learn', 'learning', 'course', 'handbook', 'cookbook', 'awesome', 'guide', 'book', 'resources', 'getting started', '入门', '教程', '路线', '学习']],
  [/^前端$/, ['前端', 'frontend', 'front-end']],
  [/^后端$/, ['后端', 'backend', 'back-end']],
  [/^(?:算法|数据结构)$/, ['算法', '数据结构', 'algorithm', 'algorithms']],
  [/^机器学习$/, ['机器学习', 'machine learning']],
  [/^深度学习$/, ['深度学习', 'deep learning']],
  [/^分布式(?:系统)?$/, ['分布式', '分布式系统', 'distributed', 'distributed systems']]
]

const TOKEN_TO_EN: Array<[RegExp, string]> = [
  [/免费|白嫖|零元|0元|免费试用/, 'free'], [/低价|便宜/, 'cheap'], [/优惠|折扣|羊毛/, 'deal'],
  [/学生|教育|认证/, 'student'], [/地区限制|区域限制|锁区|跨区|改区|换区/, 'region'],
  [/拼车|合租/, 'shared'], [/封号|被封|封禁/, 'banned'], [/降智/, 'degraded'],
  [/限流/, 'limit'], [/扫码|二维码/, 'qr'], [/报错|异常|失败/, 'error'],
  [/日区/, 'japan'], [/土耳其/, 'turkey'], [/尼日利亚/, 'nigeria'],
  [/会员|订阅/, 'pro'], [/攻略|怎么/, 'guide'], [/教程/, 'tutorial'],
  [/热门(?:项目|仓库)?|热榜|趋势|飙升榜?/, 'trending'], [/生图|画图|图片/, 'image'],
  [/谷歌/, 'Google'], [/模型|大模型/, 'AI'], [/前端/, 'frontend'], [/后端/, 'backend'],
  [/全栈/, 'fullstack'], [/算法|数据结构/, 'algorithms'], [/机器学习/, 'machine learning'],
  [/深度学习/, 'deep learning'], [/分布式(?:系统)?/, 'distributed systems'],
  [/操作系统/, 'operating systems'], [/计算机网络/, 'networking'], [/数据库/, 'database'],
  [/系统设计/, 'system design'], [/编译原理/, 'compiler'], [/网络安全/, 'cybersecurity'],
  [/云原生/, 'cloud native'], [/路线图?/, 'roadmap'], [/最佳实践/, 'best practices'],
  [/书单|推荐书/, 'books'], [/公开课|课程/, 'course'], [/实战项目/, 'projects'],
  [/入门|零基础|从零|上手|学习|如何学/, 'learn']
]

const QUERY_PLAN_PROMPT = `You split a user's search query and build targeted channel queries.
Return STRICT JSON only (no markdown fences):
{
  "intent": "deals" | "vendor_news" | "learn" | "general",
  "xZhQuery": string | null,
  "xEnQuery": string | null,
  "domesticNewsQuery": string | null,
  "zhGuideQuery": string | null,
  "githubQuery": string | null,
  "hnQuery": string | null
}
Rules:
1. Users often paste many bilingual synonyms at once; NEVER join 5+ words with spaces (AND) in xZhQuery, xEnQuery, githubQuery, or hnQuery.
2. For xZhQuery / xEnQuery, group synonymous brands with (BrandA OR "Brand B") and group 2 to 4 intent words with (w1 OR w2 OR w3), ending with "-filter:replies". Keep xZhQuery Chinese-focused and xEnQuery English-focused.
3. For githubQuery and hnQuery, output ONLY 2 to 3 core English words max (e.g. "Gemini student", "Rust roadmap", "kubernetes") because GitHub and HN Algolia treat spaces as strict AND.
4. Keep "zhGuideQuery" VERY SHORT (2 to 4 space-separated words max) so Sogou/Bing CN return tutorials instead of homepages.
5. Set "intent": "learn" when the user wants to learn a topic or find quality tutorials/roadmaps/books/courses (unless it is a deals/discount query or error troubleshooting).
6. NEVER insert vague filler words like "海外", "外网", "最新", "动态", "overseas", "latest news", and NEVER use "min_faves:" in X queries. Keep strings under 140 chars.`

export function splitSearchKeywords(query: string): string[] {
  const parts: string[] = []
  const seen = new Set<string>()
  // 优先保留 GitHub owner/repo 整体词元，再按中英文分隔符切词
  const rawMatches = query.match(/"[^"]+"|[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+|[^\s、,，+/|]+/g) ?? []
  for (const token of rawMatches) {
    const cleaned = token.replace(/^"+|"+$/g, '').trim()
    if (!cleaned || /^[-_.:;!?。！？]+$/.test(cleaned)) continue
    if (cleaned === 'OR' || cleaned === 'AND') continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    parts.push(cleaned)
    if (parts.length >= 10) break
  }
  return parts
}

const GENERIC_MODIFIERS = new Set([
  'free', 'plan', 'plans', 'student', 'edu', 'pro', 'plus', 'ultra', 'max', 'mini', 'lite',
  'builders', 'builder', 'for', 'apply', 'trial', 'fix', 'fixed', 'cheap', 'deal', 'deals',
  'promo', 'discount', 'price', 'pricing', 'limit', 'limits', 'region', 'guide', 'tutorial',
  'review', 'api', 'cli', 'sdk', 'app', 'web', 'code', 'login', 'signin', 'signup', 'auth',
  'error', 'errors', 'issue', 'issues', 'bug', 'qr', 'qrcode', 'sms', 'verify', 'verification',
  'account', 'loop', 'ai', 'llm', 'model', 'usa', 'us', 'uk', 'jp', 'hk', 'tw', 'sg', 'cn',
  '美国', '中国', '大陆', '国内', '海外', '外网', '香港', '澳门', '港澳', '台湾', '日本', '韩国',
  '新加坡', '印度', '土耳其', '尼日利亚', '巴基斯坦', '美区', '日区', '港区', '台区', '土区', '印区',
  '尼区', '国区', '外区', '免费', '白嫖', '免费领', '免费试用', '零元', '学生', '学生免费', '教育',
  '认证', '教育认证', '学生认证', '优惠', '折扣', '2折', '0刀', '0元', '羊毛', '大羊毛', '低价',
  '便宜', '合租', '拼车', '跨区', '改区', '换区', '锁区', '地区', '区域', '国家', '限制',
  '地区限制', '区域限制', '登录', '登陆', '注册', '绑定', '绑卡', '扫码', '二维码', '手机', '短信',
  '接码', '验证码', '验证', '循环', '跳转', '卡死', '无法', '失败', '报错', '错误', '异常', '失效',
  '问题', '原因', '怎么', '如何', '教程', '攻略', '指南', '申请', '试用', '解决', '解法', '修复',
  '声明', '方法', '方案', '最新', '动态', '账号', '帐号', '会员', '订阅', '套餐', '额度',
  'learn', 'learning', 'roadmap', 'tutorials', 'course', 'courses', 'handbook', 'cookbook',
  'awesome', 'resources', 'resource', 'scratch', 'started', 'getting', 'crash', 'best',
  'practices', 'practice', 'book', 'books', 'beginner', 'beginners', 'advanced',
  '学', '想学', '自学', '初学', '系统学', '学习', '入门', '路线', '路线图', '学习路线',
  '从零', '零基础', '最佳实践', '书单', '推荐书', '公开课', '课程', '实战', '实战项目',
  '怎么学', '如何学', '上手', '进阶', '推荐', '避坑', '资料', '资源', '语言',
  '2024', '2025', '2026', '2027', '400', '401', '403', '404', '429', '500', '502', '503'
])

const NON_ENTITY_ASCII_STOPWORDS = new Set([
  ...GENERIC_MODIFIERS,
  'and', 'or', 'the', 'with', 'from', 'how', 'what', 'why', 'help', 'howto', 'workaround',
  'solution', 'solve', 'solved', 'fail', 'failed', 'blocked', 'ban', 'banned', 'suspend',
  'suspended', 'phone', 'device', 'official', 'latest', 'update', 'release', 'news', 'status',
  'server', 'client', 'local', 'global', 'overseas', 'domestic', 'open', 'source', 'opensource',
  'chat', 'bot', 'agent', 'agents', 'tool', 'tools', 'dev', 'tech', 'vpn', 'proxy', 'dns', 'url',
  'http', 'https', 'oauth', 'sso', 'token', 'tokens', 'cookie', 'cookies', 'key', 'keys', 'quota',
  'rate', 'timeout', 'america', 'china', 'japan', 'hongkong', 'taiwan', 'singapore', 'turkey',
  'india', 'nigeria', 'country', 'countries', 'user', 'users', 'member', 'subscription',
  'membership', 'github', 'reddit', 'twitter', 'hackernews', 'repo', 'project'
])

const KNOWN_ZH_ENTITY_RE =
  /^(?:反重力|谷歌|字节(?:跳动)?|豆包|火山(?:引擎)?|扣子|即梦|阿里(?:云)?|通义(?:千问)?|千问|百炼|魔搭|智谱(?:清言)?|清言|月之暗面|稀宇|海螺|阶跃(?:星辰)?|百川(?:智能)?|零一万物|硅基(?:流动)?|深度求索|幻方|华为(?:云|云码道)?|码道|昇腾|鸿蒙|盘古|腾讯(?:云|元宝)?|混元|元宝|百度|文心(?:一言)?|千帆|讯飞(?:星火)?|星火|商汤|日日新|面壁(?:智能)?|无问芯穹|快手|可灵|飞书|钉钉|小红书|知乎|英伟达|微软|苹果|亚马逊|特斯拉|蓝桥杯)$/

/** 识别高区分度产品/技术/品牌/仓库实体锚点，排除国家地区、动作、状态码与泛修饰词。 */
export function extractPrimaryEntityAnchors(tokens: string[]): string[] {
  const anchors: string[] = []
  const seen = new Set<string>()

  for (const raw of tokens) {
    const cleaned = raw.trim().replace(/^["'@#]+|["']+$/g, '').trim()
    if (!cleaned) continue
    const lower = cleaned.toLowerCase()
    if (seen.has(lower) || isGenericSearchModifier(cleaned)) continue
    if (/^[+-]?\d+(?:[.,]\d+)?%?$/.test(cleaned) || /^v\d+(?:\.\d+)*$/i.test(cleaned)) continue
    if (/^\d+(?:元|刀|折|个月|年|天|小时|分钟)$/.test(cleaned)) continue

    if (/^[A-Za-z0-9._/-]+$/.test(cleaned)) {
      if (cleaned.length >= 3 && /[A-Za-z]/.test(cleaned) && !NON_ENTITY_ASCII_STOPWORDS.has(lower)) {
        seen.add(lower); anchors.push(cleaned)
      }
      continue
    }
    if (KNOWN_ZH_ENTITY_RE.test(cleaned)) {
      seen.add(lower); anchors.push(cleaned)
      continue
    }
    // 混合中英文产品标识（如 豆包MarsCode / 通义Qwen）中若英文部分具备高区分度，也视作实体锚点
    const embeddedAscii = cleaned.match(/[A-Za-z][A-Za-z0-9._-]{2,}/g) ?? []
    if (embeddedAscii.some((part) => !NON_ENTITY_ASCII_STOPWORDS.has(part.toLowerCase()))) {
      seen.add(lower); anchors.push(cleaned)
    }
  }

  return anchors
}

/** 英文词按非字母数字边界匹配，杜绝 `ai` 误匹配 `claims`/`zhuhai`/`taiwan`/`shanghai`。 */
export function matchesVariantInText(haystackLower: string, variant: string): boolean {
  const v = variant.trim().toLowerCase()
  if (!v) return false
  if (/^[a-z0-9._+\s-]+$/i.test(v)) {
    const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(haystackLower)
  }
  return haystackLower.includes(v)
}

export function isGenericSearchModifier(token: string): boolean {
  const cleaned = token.trim().toLowerCase()
  if (!cleaned) return true
  if (GENERIC_MODIFIERS.has(cleaned)) return true
  if (/^[+-]?\d{2,5}$/.test(cleaned)) return true
  return false
}

export function matchesQueryRelevance(
  text: string,
  keywords: string[]
): { totalHits: number; coreHits: number; relevant: boolean } {
  if (keywords.length === 0) return { totalHits: 0, coreHits: 0, relevant: true }
  const lower = text.toLowerCase()
  const coreKeywords = keywords.filter((k) => !isGenericSearchModifier(k))
  const primaryAnchors = extractPrimaryEntityAnchors(keywords)
  const primaryAnchorSet = new Set(primaryAnchors.map((a) => a.toLowerCase()))
  let totalHits = 0
  let coreHits = 0
  let anchorHits = 0
  for (const kw of keywords) {
    if (!expandTokenSynonyms(kw).some((v) => matchesVariantInText(lower, v))) continue
    totalHits += 1
    if (!isGenericSearchModifier(kw)) coreHits += 1
    const normalizedKw = kw.trim().replace(/^["'@#]+|["']+$/g, '').trim().toLowerCase()
    if (primaryAnchorSet.has(normalizedKw)) anchorHits += 1
  }
  if (primaryAnchors.length > 0 && anchorHits === 0) return { totalHits, coreHits, relevant: false }
  return { totalHits, coreHits, relevant: coreKeywords.length > 0 ? coreHits > 0 : totalHits > 0 }
}

const BRAND_COMPANION_MODIFIERS = new Set([
  'pro', 'plus', 'ultra', 'max', 'mini', 'lite', 'code', 'ai', 'chat', 'advanced', 'studio', 'one'
])

/** 统计除品牌锚点与套餐/子产品后缀（Pro/Plus/Code 等）以外的具体议题词命中数，防止泛品牌动态刷屏。 */
export function countSpecificTopicHits(
  text: string,
  keywords: string[]
): { specificTopicCount: number; specificTopicHits: number } {
  if (keywords.length === 0) return { specificTopicCount: 0, specificTopicHits: 0 }
  const lower = text.toLowerCase()
  const primaryAnchorSet = new Set(
    extractPrimaryEntityAnchors(keywords).map((a) => a.trim().replace(/^["'@#]+|["']+$/g, '').trim().toLowerCase())
  )
  let specificTopicCount = 0
  let specificTopicHits = 0
  for (const kw of keywords) {
    const normalized = kw.trim().replace(/^["'@#]+|["']+$/g, '').trim().toLowerCase()
    if (!normalized || primaryAnchorSet.has(normalized) || BRAND_COMPANION_MODIFIERS.has(normalized)) continue
    specificTopicCount += 1
    if (expandTokenSynonyms(kw).some((v) => matchesVariantInText(lower, v))) specificTopicHits += 1
  }
  return { specificTopicCount, specificTopicHits }
}

export function expandTokenSynonyms(token: string): string[] {
  const trimmed = token.trim()
  if (!trimmed) return []
  for (const [pattern, list] of TOKEN_SYNONYMS) {
    if (pattern.test(trimmed)) return list
  }
  return [trimmed.toLowerCase()]
}

export function detectSearchIntent(query: string, focusPreset?: KeywordSearchFocusPreset): KeywordSearchIntent {
  if (focusPreset === 'learn') return 'learn'
  if (DEALS_RE.test(query)) {
    // 含明确报错码/排障词且无免费/折扣意图的跨区排障检索（如 "Antigravity 改区 美国 403"）归入 general
    if (TROUBLESHOOT_CUE_RE.test(query) && !EXPLICIT_DEAL_CUE_RE.test(query)) return 'general'
    return 'deals'
  }
  if (LEARN_CUE_RE.test(query) && !TROUBLESHOOT_CUE_RE.test(query)) return 'learn'
  if (VENDOR_NEWS_RE.test(query)) return 'vendor_news'
  return 'general'
}

function extractBrands(query: string) {
  const matched = BRAND_RULES.filter((rule) => rule.pattern.test(query))
  return {
    en: [...new Set(matched.map((m) => m.en))],
    zh: [...new Set(matched.map((m) => m.zh))],
    domestic: [...new Set(matched.filter((m) => m.domestic).map((m) => m.zh))]
  }
}

function toEnglishTerms(keywords: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (v: string) => {
    const low = v.toLowerCase()
    if (!seen.has(low)) { seen.add(low); out.push(v) }
  }
  for (const token of keywords) {
    if (/^[A-Za-z0-9._/-]+$/.test(token)) { push(token); continue }
    for (const [pattern, en] of TOKEN_TO_EN) {
      if (pattern.test(token)) { push(en); break }
    }
  }
  return out
}

function clampGuideQuery(raw: string | null): string | null {
  if (!raw) return null
  const tokens = raw.trim().split(/\s+/).filter(Boolean).slice(0, 4)
  return tokens.length > 0 ? tokens.join(' ') : null
}

function stripMetaFiller(raw: string | null): string | null {
  if (!raw) return null
  const cleaned = raw
    .replace(/\b(?:overseas|latest|news)\b/gi, ' ')
    .replace(/海外|外网|最新动态|动态/g, ' ')
    .replace(/min_faves:\d+\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.length > 0 ? cleaned : null
}

function applyScope(plan: KeywordSearchPlan, scope: KeywordSearchScope): KeywordSearchPlan {
  if (scope === 'overseas') return { ...plan, domesticNewsQuery: null, zhGuideQuery: null }
  if (scope === 'domestic') {
    return { ...plan, xZhQuery: null, xEnQuery: null, githubQuery: null, hnQuery: null }
  }
  return plan
}

const GITHUB_LOW_SIGNAL_EXTRA_RE =
  /^(?:or|and|the|for|with|from|issue|issues|bug|bugs|error|errors|problem|help|question|switch|account|window|context|desktop|app|cli|use|using)$/i

function scoreGithubExtraTerm(term: string): number {
  if (/^\d{3,7}$/.test(term)) return 5
  if (/[_-]/.test(term) || /[a-z][A-Z]/.test(term)) return 4
  return GITHUB_LOW_SIGNAL_EXTRA_RE.test(term) ? 0 : term.length >= 5 ? 3 : 2
}

function buildMixedGithubQuery(
  keywords: string[],
  enTerms: string[],
  brandsEn: string[],
  fallback: string | null
): string | null {
  const literalAscii: string[] = []
  const errorCodes: string[] = []
  const seen = new Set<string>()
  for (const token of keywords) {
    const cleaned = token.trim().replace(/^["']+|["']+$/g, '').trim()
    if (!cleaned) continue
    if (/^\d{3,7}$/.test(cleaned) && !/^20[23]\d$/.test(cleaned)) {
      if (!seen.has(cleaned)) { seen.add(cleaned); errorCodes.push(cleaned) }
      continue
    }
    if (/^[A-Za-z0-9._+/-]{2,}$/.test(cleaned) && /[A-Za-z]/.test(cleaned)) {
      const low = cleaned.toLowerCase()
      if (!SHORT_QUERY_STOPWORDS.has(low) && !seen.has(low)) { seen.add(low); literalAscii.push(cleaned) }
    }
  }
  if (literalAscii.length === 0 && brandsEn.length > 0) {
    for (const part of brandsEn[0]!.replace(/["']/g, '').trim().split(/\s+/)) {
      const low = part.toLowerCase()
      if (part.length >= 2 && !seen.has(low)) { seen.add(low); literalAscii.push(part) }
    }
  }
  // 精确 owner/repo 查询：保留仓库名 + 至多 3 个高区分度排障词（错误码/标识符优先），避免丢词只扫全仓最新 Issue
  const exactOwnerRepo = literalAscii.find((t) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(t))
  if (exactOwnerRepo) {
    const picked = [...errorCodes, ...literalAscii.filter((t) => t !== exactOwnerRepo)]
      .sort((a, b) => scoreGithubExtraTerm(b) - scoreGithubExtraTerm(a))
      .slice(0, 3)
    return picked.length > 0 ? `${exactOwnerRepo} ${picked.join(' ')}` : exactOwnerRepo
  }
  const hasGithubTrendingCue =
    keywords.some((k) => /github/i.test(k)) &&
    keywords.some((k) => /trending|热门|热榜|趋势|飙升/i.test(k))
  if (hasGithubTrendingCue && errorCodes.length === 0) {
    const langSet = new Set(['python', 'typescript', 'javascript', 'rust', 'go', 'golang', 'java', 'cpp', 'c++', 'csharp', 'swift', 'kotlin', 'php', 'ruby', 'shell', 'vue'])
    const extras = literalAscii.filter((t) => !/^(?:github|trending|hot|top|popular|daily|weekly|monthly|today|repos?|projects?)$/i.test(t))
    if (extras.every((t) => langSet.has(t.toLowerCase()))) {
      const lang = extras[0]?.toLowerCase()
      const period = keywords.some((k) => /周榜|本周|weekly/i.test(k)) ? ' weekly' : keywords.some((k) => /月榜|本月|monthly/i.test(k)) ? ' monthly' : ''
      return lang ? `github trending ${lang}${period}` : `github trending${period}`
    }
  }
  const exactPackageSlug = literalAscii.find((t) => /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+){2,}$/.test(t))
  if (exactPackageSlug) return exactPackageSlug
  if (literalAscii.length > 0 && (errorCodes.length > 0 || literalAscii.length >= 2)) {
    const restRanked = [...errorCodes, ...literalAscii.slice(1)].sort(
      (a, b) => scoreGithubExtraTerm(b) - scoreGithubExtraTerm(a)
    )
    return compactShortEnQuery([literalAscii[0]!, ...restRanked.slice(0, 2)].join(' '), fallback)
  }

  // 若仅有 1 个英文实体且无状态码（如 "gemini 免费"），拼入映射后的英文意图词；无英文实体时绝不只输出泛修饰词
  if (literalAscii.length > 0) {
    const mergedEn = [
      ...literalAscii,
      ...enTerms.filter((t) => !literalAscii.some((a) => a.toLowerCase() === t.toLowerCase()))
    ]
    const fromMapped = compactShortEnQuery(mergedEn.slice(0, 4).join(' '), null)
    if (fromMapped && /[A-Za-z]/.test(fromMapped)) {
      return fromMapped
    }
  }

  // 纯中文或仅含状态码的排障检索：保留至多 1 个核心中文实体词 + 英文/错误码
  const cjkAnchor =
    extractPrimaryEntityAnchors(keywords).find((t) => /[\u4e00-\u9fff]/.test(t)) ??
    keywords.find((t) => /[\u4e00-\u9fff]/.test(t) && !isGenericSearchModifier(t)) ??
    null
  if (cjkAnchor) {
    const tail = [...literalAscii.slice(0, 1), ...errorCodes.slice(0, 1)]
    return [cjkAnchor, ...tail].slice(0, 3).join(' ')
  }

  return fallback
}

function buildLearnRulePlan(
  query: string,
  keywords: string[],
  brands: { en: string[]; zh: string[]; domestic: string[] },
  primaryAnchors: string[],
  enTerms: string[],
  scope: KeywordSearchScope
): KeywordSearchPlan {
  const exactOwnerRepo = keywords.find((t) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(t))
  const zhTopics: string[] = []
  const seenZh = new Set<string>()
  const pushZh = (t: string) => {
    const c = t.trim().replace(/^["']+|["']+$/g, '')
    if (!c || LEARN_MODIFIER_TOKEN_RE.test(c) || seenZh.has(c.toLowerCase())) return
    seenZh.add(c.toLowerCase()); zhTopics.push(c)
  }
  for (const t of [...brands.zh, ...primaryAnchors, ...keywords]) pushZh(t)

  const enTopics: string[] = []
  const seenEn = new Set<string>()
  const pushEn = (raw: string) => {
    for (const part of raw.replace(/["'()]/g, ' ').split(/\s+/)) {
      const c = part.trim()
      if (!c || c.length < 2 || !/[A-Za-z]/.test(c) || LEARN_MODIFIER_TOKEN_RE.test(c)) continue
      if (!seenEn.has(c.toLowerCase())) { seenEn.add(c.toLowerCase()); enTopics.push(c) }
    }
  }
  for (const t of [...brands.en, ...primaryAnchors.filter((a) => /^[A-Za-z0-9._+/-]+$/.test(a)), ...enTerms]) {
    pushEn(t)
  }

  const ghCue = /\bawesome\b/i.test(query)
    ? 'awesome'
    : /路线图?|\broadmap\b/i.test(query)
      ? 'roadmap'
      : /入门|教程|零基础|从零|怎么学|如何学|课程|公开课|\blearn(?:ing)?\b|\btutorial\b|\bcourse\b/i.test(query)
        ? 'learn'
        : 'roadmap'
  const ghQuery = exactOwnerRepo
    ? buildMixedGithubQuery(keywords, enTerms, brands.en, exactOwnerRepo)
    : enTopics.length > 0
      ? [...enTopics.slice(0, 2), ghCue].slice(0, 3).join(' ')
      : zhTopics[0] ?? buildMixedGithubQuery(keywords, enTerms, brands.en, null)
  const hnQuery =
    enTopics.length > 0 ? compactShortEnQuery(enTopics.slice(0, 3).join(' '), enTopics.slice(0, 2).join(' ')) : null
  const zhCore = zhTopics.slice(0, 2).join(' ') || enTopics[0] || keywords[0] || query.trim().slice(0, 24)
  const zhGuideRaw = /避坑|实战|最佳实践/.test(query)
    ? `${zhCore} 教程 避坑`
    : /书单|推荐书|公开课|课程/.test(query)
      ? `${zhCore} 书单 课程 推荐`
      : `${zhCore} 入门 推荐 路线`
  const zhAnchors = [...new Set([...zhTopics.slice(0, 2), ...(enTopics[0] ? [enTopics[0]] : [])])].slice(0, 2)
  const xZhHead = zhAnchors.length > 1 ? `(${zhAnchors.join(' OR ')})` : zhAnchors[0] ?? zhCore
  const xEnHead = enTopics.length > 0 ? enTopics.slice(0, 2).join(' ') : null

  return applyScope({
    intent: 'learn',
    keywords,
    xZhQuery: `${xZhHead} (学习路线 OR 教程 OR 最佳实践 OR 推荐) -filter:replies`,
    xEnQuery: xEnHead ? `(${xEnHead}) (roadmap OR tutorial OR "best resources" OR learn) -filter:replies` : null,
    domesticNewsQuery: clampGuideQuery(`${zhCore} 教程 推荐`),
    zhGuideQuery: clampGuideQuery(zhGuideRaw),
    githubQuery: ghQuery,
    hnQuery
  }, scope)
}

export function buildRulePlan(
  query: string,
  scope: KeywordSearchScope = 'all',
  focusPreset?: KeywordSearchFocusPreset
): KeywordSearchPlan {
  const keywords = splitSearchKeywords(query)
  const intent = detectSearchIntent(query, focusPreset)
  const brands = extractBrands(query)
  const primaryAnchors = extractPrimaryEntityAnchors(keywords)
  const enTerms = toEnglishTerms(keywords)
  if (intent === 'learn') return buildLearnRulePlan(query, keywords, brands, primaryAnchors, enTerms, scope)

  const asciiAnchors = primaryAnchors.filter((a) => /^[A-Za-z0-9._+/-]+$/.test(a))
  const enSeed = brands.en.length > 0 ? brands.en : asciiAnchors.length > 0 ? asciiAnchors : intent === 'deals' ? ['"Google AI Pro"', 'Gemini', '"ChatGPT Plus"', 'Claude'] : []

  if (intent === 'deals') {
    const xBrandsZh = brands.zh.length > 0 ? brands.zh.slice(0, 3).join(' OR ') : primaryAnchors.length > 0 ? primaryAnchors.slice(0, 3).join(' OR ') : 'Gemini OR "Google AI" OR ChatGPT OR Claude'
    const xBrandsEn = enSeed.slice(0, 3).join(' OR ')
    const nonBrandZh = keywords.filter((k) => !BRAND_RULES.some((b) => b.pattern.test(k)))
    const zhMods = nonBrandZh.length > 0 ? [...new Set([...nonBrandZh, '免费', '白嫖', '优惠', '学生认证'])].slice(0, 5) : ['学生认证', '低价', '跨区', '日区', '免费', '优惠']
    const enMods = enTerms.length >= 2 ? [...new Set([...enTerms.slice(1), 'free', 'student', 'promo', 'cheap'])].slice(0, 5) : ['free', 'student', 'cheap', 'promo', 'region']
    const mainBrand = brands.zh[0] ?? primaryAnchors[0] ?? keywords[0] ?? 'Gemini'
    const newsBrands = brands.zh.length > 0 ? brands.zh.slice(0, 4).join(' OR ') : primaryAnchors.length > 0 ? primaryAnchors.slice(0, 4).join(' OR ') : 'Gemini OR OpenAI OR DeepSeek OR 豆包 OR 通义千问'
    const guideWords = keywords.length >= 2 ? keywords : [mainBrand, '免费', '优惠']
    const defaultDealsEn = `${(enSeed[0] ?? 'AI').replace(/"/g, '')} free`
    const enCodeQuery = buildMixedGithubQuery(keywords, enTerms, brands.en, defaultDealsEn) ?? defaultDealsEn
    return applyScope({
      intent, keywords,
      xZhQuery: `(${xBrandsZh}) (${zhMods.join(' OR ')}) -filter:replies`,
      xEnQuery: `(${xBrandsEn}) (${enMods.join(' OR ')}) -filter:replies`,
      domesticNewsQuery: `(${newsBrands}) (${zhMods.slice(0, 4).join(' OR ')})`,
      zhGuideQuery: clampGuideQuery(guideWords.join(' ')),
      githubQuery: enCodeQuery,
      hnQuery: compactShortEnQuery(enTerms.join(' '), defaultDealsEn) ?? defaultDealsEn
    }, scope)
  }

  if (intent === 'vendor_news') {
    const domVendors = brands.domestic.length > 0 ? brands.domestic.join(' OR ') : 'DeepSeek OR 豆包 OR 通义千问 OR 智谱 OR Kimi OR MiniMax'
    const nonBrand = keywords.filter((k) => !BRAND_RULES.some((b) => b.pattern.test(k))).slice(0, 2)
    const xBase = keywords.length >= 2 ? keywords.slice(0, 4).join(' ') : brands.en.slice(0, 3).join(' OR ') || brands.zh.slice(0, 3).join(' OR ') || keywords[0] || query
    const enQuery = enTerms.slice(0, 3).join(' ')
    const ghQuery = buildMixedGithubQuery(keywords, enTerms, brands.en, null)
    return applyScope({
      intent, keywords,
      xZhQuery: `${xBase} -filter:replies`,
      xEnQuery: enQuery ? `${enQuery} -filter:replies` : null,
      domesticNewsQuery: nonBrand.length > 0 ? `(${domVendors}) (${nonBrand.join(' OR ')})` : domVendors,
      zhGuideQuery: clampGuideQuery(keywords.join(' ')),
      githubQuery: ghQuery,
      hnQuery: compactShortEnQuery(enQuery, ghQuery)
    }, scope)
  }

  const core = keywords.join(' ') || query.trim().slice(0, 50)
  const enQuery = enTerms.slice(0, 4).join(' ')
  const ghQuery = buildMixedGithubQuery(keywords, enTerms, brands.en, null)
  const hnEn = compactShortEnQuery(enQuery, null)
  return applyScope({
    intent, keywords,
    xZhQuery: `${core} -filter:replies`,
    xEnQuery: enQuery ? `${enQuery}${enTerms.length === 1 ? ' AI' : ''} -filter:replies` : null,
    domesticNewsQuery: core,
    zhGuideQuery: clampGuideQuery(core),
    githubQuery: ghQuery,
    hnQuery: hnEn ?? (ghQuery && !/[\u4e00-\u9fff]/.test(ghQuery) ? ghQuery : null)
  }, scope)
}

export const buildHeuristicPlan = buildRulePlan

function cleanStr(val: unknown, fallback: string | null): string | null {
  if (val === null) return null
  if (typeof val !== 'string') return fallback
  const trimmed = val.trim().slice(0, 180)
  return trimmed.length > 0 ? trimmed : fallback
}

const SHORT_QUERY_STOPWORDS = new Set([
  'plan', 'restriction', 'restrictions', 'limit', 'limits', 'guide', 'review', 'official',
  'github', 'git', 'hn', 'hackernews', 'reddit', 'twitter', 'repo', 'project',
  'and', 'or', 'the', 'for', 'with'
])

/** 收紧 GitHub/HN 检索词至最多 3 个高区分度英文核心词，防止全词 AND 交集导致 0 命中。 */
export function compactShortEnQuery(raw: string | null, fallback: string | null): string | null {
  if (raw === null) return null
  const tokens = raw
    .replace(/["'()]/g, ' ')
    .replace(/\b(?:OR|AND)\b/gi, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => /^[A-Za-z0-9._+/-]{2,}$/.test(t) && !SHORT_QUERY_STOPWORDS.has(t.toLowerCase()))

  if (tokens.length === 0) return fallback
  // 若仅剩纯数字（如单独的 "403"）而无任何英文标识且存在更完整的 fallback，优先回退 fallback
  if (!tokens.some((t) => /[A-Za-z]/.test(t)) && fallback) return fallback
  const lowerSet = new Set(tokens.map((t) => t.toLowerCase()))
  const deduped: string[] = []
  const seen = new Set<string>()
  for (const t of tokens) {
    const low = t.toLowerCase()
    if (seen.has(low)) continue
    // 有具体产品名 Gemini 且词数充足时，去掉冗余泛词 google / ai / pro 以免交集过窄
    if (lowerSet.has('gemini') && tokens.length > 2 && (low === 'google' || low === 'ai' || low === 'pro')) {
      continue
    }
    seen.add(low)
    deduped.push(t)
    if (deduped.length >= 2 && lowerSet.has('gemini')) break
    if (deduped.length >= 3) break
  }
  return deduped.length > 0 ? deduped.join(' ') : fallback
}

/** 拦截 LLM 输出的扁平长串 AND 检索式（无 OR 且词数 > 4），回退为规则分组 OR 检索式。 */
export function sanitizeXQuery(raw: string | null, fallback: string | null): string | null {
  const cleaned = stripMetaFiller(raw)
  if (!cleaned) return fallback
  const body = cleaned.replace(/-filter:\S+/gi, '').trim()
  if (!body) return fallback
  const wordCount = body.split(/\s+/).filter(Boolean).length
  if (!/\bOR\b/i.test(body) && wordCount > 4) {
    return fallback ?? cleaned
  }
  return cleaned
}

export async function planKeywordSearch(
  query: string,
  scope: KeywordSearchScope,
  llm?: Pick<LlmClient, 'hasApiKey' | 'complete'>,
  useLlm = true,
  signal?: AbortSignal,
  focusPreset?: KeywordSearchFocusPreset
): Promise<KeywordSearchPlan> {
  const fallback = buildRulePlan(query, scope, focusPreset)
  if (!useLlm || !llm?.hasApiKey()) return fallback

  try {
    const timeout = AbortSignal.timeout(PLAN_TIMEOUT_MS)
    const combinedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
    const presetLine = focusPreset && focusPreset !== 'auto' ? `\nFocus preset: ${focusPreset}` : ''
    const raw = await llm.complete(
      [
        { role: 'system', content: QUERY_PLAN_PROMPT },
        {
          role: 'user',
          content: `Search query: ${query.trim()}\nSplit keywords: ${JSON.stringify(fallback.keywords ?? [])}\nScope: ${scope}${presetLine}`
        }
      ],
      combinedSignal
    )
    const parsed = extractJson(raw)
    if (!parsed || typeof parsed !== 'object') return fallback

    const rec = parsed as Record<string, unknown>
    const intent: KeywordSearchIntent =
      focusPreset === 'learn'
        ? 'learn'
        : rec.intent === 'deals' || rec.intent === 'vendor_news' || rec.intent === 'learn' || rec.intent === 'general'
          ? rec.intent
          : fallback.intent

    const merged: KeywordSearchPlan = {
      intent,
      keywords: fallback.keywords ?? [],
      xZhQuery: sanitizeXQuery(cleanStr(rec.xZhQuery, fallback.xZhQuery), fallback.xZhQuery),
      xEnQuery: sanitizeXQuery(cleanStr(rec.xEnQuery, fallback.xEnQuery), fallback.xEnQuery),
      domesticNewsQuery: cleanStr(rec.domesticNewsQuery, fallback.domesticNewsQuery) ?? fallback.domesticNewsQuery,
      zhGuideQuery: clampGuideQuery(cleanStr(rec.zhGuideQuery, fallback.zhGuideQuery) ?? fallback.zhGuideQuery),
      githubQuery: compactShortEnQuery(cleanStr(rec.githubQuery, fallback.githubQuery), fallback.githubQuery),
      hnQuery: compactShortEnQuery(cleanStr(rec.hnQuery, fallback.hnQuery), fallback.hnQuery)
    }

    return applyScope(merged, scope)
  } catch {
    return fallback
  }
}
