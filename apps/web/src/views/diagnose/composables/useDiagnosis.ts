import { onMounted, ref } from 'vue'
import {
  createDiagnosis,
  getDiagnosis,
  listDiagnoses,
  submitDiagnosisFeedback,
  type DiagnosisCard,
  type DiagnosisTag
} from '@/api/resources'

export function useDiagnosis() {
  const text = ref('')
  const imageUrls = ref('')
  const loading = ref(false)
  const error = ref<string | null>(null)
  const card = ref<DiagnosisCard | null>(null)
  const history = ref<DiagnosisCard[]>([])
  const feedback = ref<Record<string, 'confirmed' | 'false_positive'>>({})
  const pointFeedback = ref<Record<string, 'confirmed' | 'false_positive'>>({})

  async function loadHistory() {
    try {
      history.value = (await listDiagnoses()).items
    } catch {
      history.value = []
    }
  }

  async function diagnose() {
    if (!text.value.trim()) {
      error.value = '先粘贴一条消息'
      return
    }

    loading.value = true
    error.value = null
    feedback.value = {}
    pointFeedback.value = {}

    const images = imageUrls.value
      .split(/\s+/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 4)

    try {
      card.value = await createDiagnosis({
        text: text.value.trim(),
        ...(images.length > 0 ? { imageUrls: images } : {})
      })
      await loadHistory()
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '诊断失败'
    } finally {
      loading.value = false
    }
  }

  async function rate(tag: DiagnosisTag, verdict: 'confirmed' | 'false_positive') {
    if (!card.value) return
    try {
      await submitDiagnosisFeedback(card.value.id, { tag, verdict })
      feedback.value = { ...feedback.value, [tag]: verdict }
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '反馈失败'
    }
  }

  async function ratePoint(pointId: string, verdict: 'confirmed' | 'false_positive') {
    if (!card.value) return
    try {
      await submitDiagnosisFeedback(card.value.id, {
        tag: card.value.tags[0] ?? 'unverified',
        verdict,
        pointId
      })
      pointFeedback.value = { ...pointFeedback.value, [pointId]: verdict }
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '反馈提交失败'
    }
  }

  function open(item: DiagnosisCard) {
    card.value = item
    text.value = item.inputText
    imageUrls.value = item.imageUrls.join(' ')
    feedback.value = {}
    pointFeedback.value = {}
    error.value = null
  }

  /** 从采集页跳转过来时按 id 加载已有分析结果。 */
  async function openById(id: string) {
    try {
      const item = await getDiagnosis(id)
      open(item)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '加载分析结果失败'
    }
  }

  onMounted(loadHistory)

  return {
    text,
    imageUrls,
    loading,
    error,
    card,
    history,
    feedback,
    pointFeedback,
    diagnose,
    rate,
    ratePoint,
    open,
    openById
  }
}