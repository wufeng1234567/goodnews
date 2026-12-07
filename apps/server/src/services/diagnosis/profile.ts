import type {
  DiagnosisEntity,
  DiagnosisEntityProfile,
  DiagnosisLanguage,
  DiagnosisQuestionType,
  DiagnosisRegion,
  DiagnosisTopic
} from '@goodnews/contracts'

const DOMESTIC_HINTS = [
  /中国/,
  /国务院/,
  /人民政府/,
  /人民银行/,
  /央行/,
  /发改委/,
  /外交部/,
  /教育部/,
  /工信部/,
  /国家/,
  /北京/,
  /上海/,
  /广东/
]

const FOREIGN_HINTS = [
  /美国/,
  /白宫/,
  /国会/,
  /欧盟/,
  /北约/,
  /联合国/,
  /特朗普/,
  /拜登/,
  /普京/,
  /泽连斯基/,
  /马斯克/,
  /路透/,
  /美联/,
  /BBC/,
  /Reuters/,
  /AP/,
  /Ukraine/,
  /Trump/,
  /Russia/
]

const HEALTH_HINTS = [
  /健康/,
  /疾病/,
  /癌/,
  /医生/,
  /医学/,
  /药/,
  /营养/,
  /寿命/,
  /延寿/,
  /血压/,
  /血糖/,
  /减肥/,
  /睡眠/,
  /咖啡/,
  /饮食/,
  /疫苗/,
  /病毒/,
  /感染/,
  /治疗/,
  /医院/,
  /\b(health|diet|cancer|coffee|sleep|vaccine|disease|medical)\b/i
]

const EDUCATION_HINTS = [
  /教育/,
  /高校/,
  /大学/,
  /学院/,
  /学校/,
  /竞赛/,
  /学科/,
  /招生/,
  /学历/,
  /学位/,
  /留学/,
  /考试/,
  /白皮书/,
  /蓝桥杯/,
  /挑战杯/,
  /双一流/,
  /\b(education|university|college|school|student|curriculum)\b/i
]

const SCIENCE_HINTS = [
  /研究/,
  /论文/,
  /实验/,
  /科学/,
  /天文/,
  /量子/,
  /\b(study|research|paper|experiment|physics|chemistry|biology)\b/i
]

const TECH_HINTS = [
  /芯片/,
  /人工智能/,
  /\bAI\b/,
  /大模型/,
  /开源/,
  /多模态/,
  /推理模型/,
  /参数/,
  /手机/,
  /操作系统/,
  /卫星/,
  /火箭/,
  /新能源/,
  /电池/,
  /\b(chip|semiconductor|model|satellite|battery|llm|moe|open[- ]?weight|openai|anthropic|claude|gemini|deepseek|minimax|qwen|llama|gpu|nvidia|github|huggingface|arxiv)\b/i
]

const FINANCE_HINTS = [
  /股/,
  /基金/,
  /利率/,
  /汇率/,
  /房价/,
  /通胀/,
  /\bGDP\b/i,
  /经济/,
  /银行/,
  /降息/,
  /加息/,
  /\b(stock|rate|inflation|economy|bank)\b/i
]

const POLICY_HINTS = [
  /政策/,
  /法规/,
  /国务院/,
  /人大/,
  /政府/,
  /部长/,
  /领导/,
  /会议/,
  /发布会/,
  /外交部/,
  /央行/,
  /\b(policy|government|ministry|parliament)\b/i
]

/** 问题领域识别：决定检索域，避免健康类问题去政府网或通讯社找。 */
export function detectTopic(text: string): DiagnosisTopic {
  if (HEALTH_HINTS.some((pattern) => pattern.test(text))) return 'health'
  if (EDUCATION_HINTS.some((pattern) => pattern.test(text))) return 'education'
  if (SCIENCE_HINTS.some((pattern) => pattern.test(text))) return 'science'
  if (FINANCE_HINTS.some((pattern) => pattern.test(text))) return 'finance'
  if (TECH_HINTS.some((pattern) => pattern.test(text))) return 'tech'
  if (POLICY_HINTS.some((pattern) => pattern.test(text))) return 'policy'
  return 'general'
}

function detectLanguage(text: string): DiagnosisLanguage {
  const chinese = (text.match(/[\u4e00-\u9fa5]/g) ?? []).length
  const latinWords = text.match(/[A-Za-z]{2,}/g) ?? []
  if (chinese === 0 && latinWords.length > 0) return 'en'
  if (chinese > 0 && latinWords.length > 0) return 'mixed'
  return 'zh'
}

function detectRegion(text: string, entities: DiagnosisEntity[]): DiagnosisRegion {
  const haystack = `${text} ${entities.map((entity) => entity.name).join(' ')}`
  const domestic = DOMESTIC_HINTS.some((pattern) => pattern.test(haystack))
  const foreign = FOREIGN_HINTS.some((pattern) => pattern.test(haystack))
  if (domestic && foreign) return 'mixed'
  if (foreign) return 'international'
  return 'domestic'
}

function detectQuestionType(text: string): DiagnosisQuestionType {
  if (/说过|有没有说|是否说过|原话|表态|声明|称过/.test(text)) return 'statement'
  if (/\b(did|does|has|have)\b[^?]{0,50}\b(say|said|state|stated|claim|claimed|deny|denied)\b/i.test(text)) {
    return 'statement'
  }
  if (/是真的吗|真假|谣言|辟谣|可信|是否属实/.test(text)) return 'verification'
  if (/\b(true|false|fake|hoax|debunk|fact[- ]?check|misinformation)\b/i.test(text)) {
    return 'verification'
  }
  if (/什么时候|何时|哪一天|日期|时间线/.test(text)) return 'timeline'
  if (/\b(when|what date|date of)\b/i.test(text)) return 'timeline'
  if (/多少钱|价格|收费|售价|费用/.test(text)) return 'price'
  if (/\b(price|cost|how much)\b/i.test(text)) return 'price'
  return 'other'
}

export function detectTimeHint(text: string): string | null {
  const zhMatch = text.match(/20\d{2}年(?:\d{1,2}月)?(?:\d{1,2}日)?|近日|昨天|本周|上周|今年|去年/)
  if (zhMatch?.[0]) return zhMatch[0]
  const isoMatch = text.match(/\b(20\d{2}[-/]\d{1,2}[-/]\d{1,2})\b/)
  return isoMatch?.[1] ? isoMatch[1].replace(/\//g, '-') : null
}

function detectSpeechType(text: string): string | null {
  if (/推文|社交媒体|发文|发帖/.test(text)) return '社交媒体发文'
  if (/视频|录像|片段/.test(text)) return '视频'
  if (/采访/.test(text)) return '采访'
  if (/演讲|讲话/.test(text)) return '演讲'
  if (/原话|文字稿|记录/.test(text)) return '原话记录'
  return null
}

function detectOccasion(text: string): string | null {
  if (/记者会|新闻发布会|发布会/.test(text)) return '记者会'
  if (/国会|听证/.test(text)) return '国会听证'
  if (/白宫/.test(text)) return '白宫场合'
  if (/社交媒体|推文|发文/.test(text)) return '社交媒体'
  if (/采访/.test(text)) return '媒体采访'
  return null
}

function buildEnglishQuery(
  text: string,
  entities: DiagnosisEntity[],
  questionType: DiagnosisQuestionType,
  llmEnglishQuery?: string | null
): string | null {
  if (llmEnglishQuery && llmEnglishQuery.trim()) return llmEnglishQuery.trim()

  const rawLatin = entities
    .map((entity) => entity.name.trim())
    .filter((name) => /[A-Za-z]{2,}/.test(name))

  const uniqueLatin: string[] = []
  const seenLatin = new Set<string>()
  for (const name of rawLatin) {
    const lower = name.toLowerCase()
    if (!seenLatin.has(lower)) {
      seenLatin.add(lower)
      uniqueLatin.push(name)
    }
  }

  const latinEntities = uniqueLatin.filter(
    (name) =>
      !uniqueLatin.some(
        (other) =>
          other.toLowerCase() !== name.toLowerCase() &&
          other.toLowerCase().includes(name.toLowerCase())
      )
  )

  if (latinEntities.length > 0) {
    const intent =
      questionType === 'statement'
        ? 'statement video transcript'
        : questionType === 'verification'
          ? 'fact check'
          : questionType === 'timeline'
            ? 'schedule date'
            : questionType === 'price'
              ? 'price official'
              : ''
    return `${latinEntities.join(' ')} ${intent}`.trim()
  }

  if (/特朗普|Trump/i.test(text)) {
    return questionType === 'statement'
      ? 'Trump statement Ukraine transcript video'
      : 'Trump Ukraine'
  }
  if (/乌克兰|Ukraine/i.test(text)) return 'Ukraine statement'
  return null
}

export function inferEntityProfile(
  text: string,
  entities: DiagnosisEntity[],
  llmEnglishQuery?: string | null
): DiagnosisEntityProfile {
  const language = detectLanguage(text)
  const region = detectRegion(text, entities)
  const questionType = detectQuestionType(text)

  return {
    language,
    region,
    questionType,
    timeHint: detectTimeHint(text),
    speechType: detectSpeechType(text),
    occasion: detectOccasion(text),
    englishQuery: buildEnglishQuery(text, entities, questionType, llmEnglishQuery),
    topic: detectTopic(text)
  }
}