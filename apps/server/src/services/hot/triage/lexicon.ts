export type KeywordRule = {
  label: string
  pattern: RegExp
  weight: number
}

export const AI_RULES: KeywordRule[] = [
  // 核心大模型与研究机构（+18）
  { label: 'OpenAI', pattern: /\bopenai\b/i, weight: 18 },
  { label: 'Anthropic', pattern: /\banthropic\b/i, weight: 18 },
  { label: 'Claude', pattern: /\bclaude\b/i, weight: 18 },
  { label: 'DeepSeek', pattern: /\bdeepseek\b/i, weight: 18 },
  { label: 'Gemini', pattern: /\bgemini\b/i, weight: 18 },
  { label: 'GPT', pattern: /\bgpt[-\s]?(?:4|5|6|o\d?)\b|\bchatgpt\b/i, weight: 18 },
  { label: 'Qwen', pattern: /\bqwen\d*(?:\.\d+)?\b/i, weight: 18 },
  { label: 'Llama', pattern: /\b(?:llama[-\s]?\d|localllama)\b/i, weight: 18 },
  { label: 'Mistral', pattern: /\bmistral\b/i, weight: 18 },
  { label: 'Grok/xAI', pattern: /\b(?:xai|grok)\b/i, weight: 18 },
  { label: 'LLM', pattern: /\bllms?\b|large language model|language model/i, weight: 18 },
  { label: '大模型', pattern: /大模型|基座模型|语言模型/, weight: 18 },
  { label: '开源权重', pattern: /open[-\s]?weights?|开源权重|开源模型/i, weight: 18 },
  { label: '推理模型', pattern: /\breasoning model\b|\bmoe\b|\bagi\b|mixture[-\s]of[-\s]experts/i, weight: 18 },
  { label: 'DeepMind', pattern: /\bdeepmind\b|\bminimax\b/i, weight: 18 },

  // 技术栈、Agent 与算力（+12）
  { label: 'AI Agent', pattern: /\b(?:ai\s+agents?|agentic|coding\s+agent|computer\s+use)\b|智能体/i, weight: 12 },
  { label: 'MCP/RAG', pattern: /\b(?:mcp|rag|rlhf|rlvr|post-training|fine-?tuning)\b/i, weight: 12 },
  { label: '算力芯片', pattern: /\b(?:nvidia|cuda|h100|b200|gb200|tpu|npu|ascend|ai\s+chips?)\b|算力|芯片/i, weight: 12 },
  { label: '多模态/世界模型', pattern: /\b(?:multimodal|world\s+model|diffusion|vision-language|vlm|speculative\s+decoding|kv\s+cache)\b/i, weight: 12 },
  { label: '前沿研究', pattern: /\b(?:hugging\s*face|arxiv|transformer|reinforcement\s+learning|benchmark|sota|pretraining)\b/i, weight: 12 },

  // 泛 AI 词汇（+6，需配合其他指标才能达到入围阈值）
  { label: 'AI', pattern: /\b(?:ai|ml)\b|artificial intelligence|machine learning|generative ai|人工智能|机器学习/i, weight: 6 }
]

export const TECH_RULES: KeywordRule[] = [
  // 硬科技、安全与底层基础设施（+15）
  { label: '网络安全', pattern: /\b(?:cybersecurity|zero-day|0-day|vulnerability|ransomware|post-quantum|cryptography|encryption|phishing)\b|漏洞|加密/i, weight: 15 },
  { label: '系统开源', pattern: /\b(?:linux|kernel|open[-\s]?source|compiler|wasm|rust|kubernetes|postgres)\b|开源项目|操作系统/i, weight: 15 },
  { label: '半导体/航天', pattern: /\b(?:semiconductor|spacex|starlink|quantum\s+computing|robotics|humanoid)\b|半导体|量子计算|机器人/i, weight: 15 },
  { label: '科技巨头', pattern: /\b(?:cloudflare|apple|microsoft|google|meta|amazon|intel|amd|tsmc)\b/i, weight: 12 },

  // 泛科技词汇（+8）
  { label: '软件工程', pattern: /\b(?:software|hardware|cloud|browser|developer|programming|macos|chrome|ios|android)\b/i, weight: 8 }
]

export const POLITICS_RULES: KeywordRule[] = [
  // 核心国际时政与政策（+18）
  { label: '关税贸易', pattern: /\btariffs?\b|\btrade\s+war\b|关税|贸易战/i, weight: 18 },
  { label: '制裁管制', pattern: /\bsanctions?\b|\bexport\s+controls?\b|制裁|出口管制/i, weight: 18 },
  { label: '停火/条约', pattern: /\b(?:ceasefire|treaty|executive\s+order|legislation)\b|停火|法案|行政令/i, weight: 18 },
  { label: '议会/国会', pattern: /\b(?:parliament|congress|senate|white\s+house|state\s+department|pentagon)\b|国会|参议院|白宫|五角大楼/i, weight: 18 },
  { label: '国际组织', pattern: /\b(?:un\s+security\s+council|united\s+nations|nato|g7|g20|eu\s+commission|icc)\b|联合国|北约|欧盟/i, weight: 18 },
  { label: '选举', pattern: /\belections?\b|\bimpeachment\b|\breferendum\b|大选|选举|弹劾/i, weight: 18 },

  // 地缘冲突与外交（+12）
  { label: '地缘外交', pattern: /\b(?:geopolitics|diplomacy|ambassador|summit|bilateral|prime\s+minister|foreign\s+minister)\b|地缘政治|外交|峰会/i, weight: 12 },
  { label: '军事安全', pattern: /\b(?:airstrike|missile|nuclear|ceasefire|military|border|troops|rebel|hezbollah|houthi|ukraine|gaza)\b|空袭|导弹|核设施|军事/i, weight: 12 },
  { label: '政局抗议', pattern: /\b(?:protests?|opposition|crackdown|coup|detained|deportation|immigration)\b|抗议|政局/i, weight: 12 },

  // 泛政务词汇（+6）
  { label: '政务政策', pattern: /\b(?:government|policy|federal|ministry|minister|president|lawmakers?|senators?)\b|政府|政策|监管/i, weight: 6 }
]

export const AI_PENALTIES: KeywordRule[] = [
  { label: '币圈/促销消歧', pattern: /\b(?:crypto\s+ai|memecoin|airdrop|presale|coupon|discount\s+code|deal\s+of\s+the\s+day)\b/i, weight: -15 }
]

export const POLITICS_PENALTIES: KeywordRule[] = [
  { label: '体育消歧', pattern: /\b(?:premier\s+league|champions\s+league|europa\s+league|nba|fifa|world\s+cup|var|arsenal|manchester\s+united|chelsea|liverpool)\b/i, weight: -18 },
  { label: '娱乐游戏消歧', pattern: /\b(?:box\s+office|oscars|grammy|celebrity|weather\s+forecast|gta\s*(?:vi|6)|wordle|pok[eé]mon)\b/i, weight: -18 }
]

export const SOURCE_BONUS_BY_ID: Record<string, number> = {
  'src-github-trending': 10,
  'src-hf-papers': 10,
  'src-hn-ai': 10,
  'src-openai-blog': 10,
  'src-techcrunch-ai': 10,
  'src-verge-ai': 10,
  'src-bbc-world': 10,
  'src-guardian-world': 10,
  'src-reddit-localllama': 8,
  'src-reddit-openai': 8,
  'src-reddit-claude': 8,
  'src-v2ex-hot': 8,
  'src-nodeseek-rss': 8,
  'src-x-news': 6,
  'src-x-trending': 6,
  'src-x-ai': 6,
  'src-x-politics': 6
}

/** 对文本运行单组白盒词典规则，返回累计分（单规则只计一次）与命中标签。 */
export function evaluateRules(
  text: string,
  rules: KeywordRule[]
): { score: number; tags: string[] } {
  let score = 0
  const tags: string[] = []
  for (const rule of rules) {
    if (rule.pattern.test(text)) {
      score += rule.weight
      tags.push(rule.label)
    }
  }
  return { score, tags }
}
