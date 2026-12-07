<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  analyzeCommentInsights,
  type CommentInsightSourcePlatform,
  type CommentInsightsResult
} from '@/api/resources'
import CommentInsightsPanel from '@/components/CommentInsightsPanel.vue'

type SourceOption = {
  value: CommentInsightSourcePlatform
  label: string
}

const SOURCE_OPTIONS: SourceOption[] = [
  { value: 'taobao', label: '淘宝' },
  { value: 'jd', label: '京东' },
  { value: 'xiaohongshu', label: '小红书' },
  { value: 'douyin', label: '抖音' },
  { value: 'pasted', label: '通用' }
]

const SAMPLE_PRODUCT = '帕尼缇娜香氛洗衣液'
const SAMPLE_REVIEWS = [
  '香味真的高级，晾干后衣服有淡淡的木质花香，留香两三天没问题，已经回购第三次了！',
  '洗白T恤领口汗渍和油点很干净，机洗漂两遍不粘腻，手洗也不干涩不伤手。',
  '性价比挺高的，活动囤了两桶送了补充装，比商超便宜一大截。',
  '差评！快递外箱都压烂了，瓶口漏了一半出来，整个袋子全是洗衣液黏糊糊的，包装太敷衍。',
  '泵头设计太难按了，按半天出不来多少，用到剩三分之一根本抽不上来，必须拧开倒。',
  '味道有点偏浓，刚洗完阳台全是香精味，对浓香敏感的人慎买。',
  '机洗倒一盖泡沫还是偏多，快洗模式冲不干净，得额外多漂洗一次。',
  '请问这款婴儿衣服和敏感肌贴身衣物能用吗？不含荧光剂吧？',
  '真丝睡衣和羊毛衫可以直接机洗吗，还是只能洗普通棉质？',
  '两公斤装一家三口大概能用多久？一般机洗一桶衣服倒多少合适？',
  '刚收到货感觉瓶身印刷和之前买的不太一样，怎么辨别是不是官方正品？',
  '好评！',
  '很好很不错666',
  '系统默认好评'
].join('\n')

const SOCIAL_URL_RE =
  /(?:https?:\/\/)?(?:www\.|m\.|v\.)?(?:bilibili\.com\/(?:video|bangumi|opus)|b23\.tv\/|douyin\.com\/|iesdouyin\.com\/|xiaohongshu\.com\/|xhslink\.com\/)|\bBV1[0-9A-Za-z]{10}\b/i

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
}>()

const sourcePlatform = ref<CommentInsightSourcePlatform>('taobao')
const productName = ref('')
const rawInput = ref('')
const forceTextMode = ref(false)
const formExpanded = ref(true)
const loading = ref(false)
const error = ref<string | null>(null)
const result = ref<CommentInsightsResult | null>(null)
const textareaRef = ref<HTMLTextAreaElement | null>(null)

let controller: AbortController | null = null

const detectedSocialLink = computed(() => {
  const trimmed = rawInput.value.trim()
  if (!trimmed || trimmed.length > 500) return false
  const nonEmptyLines = trimmed.split(/\r?\n/).filter((line) => line.trim().length > 0)
  if (nonEmptyLines.length > 2) return false
  return SOCIAL_URL_RE.test(trimmed)
})

const useUrlMode = computed(() => detectedSocialLink.value && !forceTextMode.value)

const inputLineCount = computed(
  () => rawInput.value.split(/\r?\n/).filter((line) => line.trim().length > 0).length
)

const activeSourceLabel = computed(
  () => SOURCE_OPTIONS.find((opt) => opt.value === sourcePlatform.value)?.label ?? '通用'
)

const canSubmit = computed(() => !loading.value && rawInput.value.trim().length > 0)

watch(rawInput, () => {
  if (!detectedSocialLink.value) forceTextMode.value = false
})

function lockScroll(locked: boolean) {
  document.body.style.overflow = locked ? 'hidden' : ''
}

function handleClose() {
  controller?.abort()
  controller = null
  loading.value = false
  emit('close')
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  handleClose()
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      lockScroll(true)
      window.addEventListener('keydown', onKeydown)
      if (!result.value) formExpanded.value = true
      await nextTick()
      if (formExpanded.value) textareaRef.value?.focus()
      return
    }
    lockScroll(false)
    window.removeEventListener('keydown', onKeydown)
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  controller?.abort()
  window.removeEventListener('keydown', onKeydown)
  lockScroll(false)
})

function fillSample() {
  sourcePlatform.value = 'taobao'
  productName.value = SAMPLE_PRODUCT
  rawInput.value = SAMPLE_REVIEWS
  forceTextMode.value = false
  error.value = null
  formExpanded.value = true
  void nextTick(() => textareaRef.value?.focus())
}

function clearAll() {
  controller?.abort()
  controller = null
  loading.value = false
  productName.value = ''
  rawInput.value = ''
  forceTextMode.value = false
  error.value = null
  result.value = null
  formExpanded.value = true
  void nextTick(() => textareaRef.value?.focus())
}

async function runAnalyze() {
  const trimmed = rawInput.value.trim()
  if (!trimmed || loading.value) return
  controller?.abort()
  const current = new AbortController()
  controller = current
  loading.value = true
  error.value = null

  const cleanProduct = productName.value.trim()
  try {
    const payload = useUrlMode.value
      ? {
          url: trimmed,
          ...(cleanProduct ? { productName: cleanProduct } : {}),
          category: 'auto' as const
        }
      : {
          rawText: trimmed,
          sourcePlatform: sourcePlatform.value,
          ...(cleanProduct ? { productName: cleanProduct } : {}),
          category: 'auto' as const
        }
    const res = await analyzeCommentInsights(payload, { signal: current.signal })
    if (current.signal.aborted) return
    result.value = res
    formExpanded.value = false
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') return
    error.value = cause instanceof Error ? cause.message : '分析失败，请检查输入后重试'
  } finally {
    if (controller === current) {
      loading.value = false
      controller = null
    }
  }
}

function onTextareaKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault()
    void runAnalyze()
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="prim-fade">
      <div v-if="open" class="prim-mask" @click.self="handleClose">
        <div
          class="prim-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="prim-modal-title"
        >
          <header class="prim-head">
            <div class="prim-head__left">
              <h2 id="prim-modal-title" class="prim-title">评价洞察</h2>
              <span
                class="prim-subtitle"
                title="支持淘宝/京东评价、评论区文本粘贴或 B站/抖音/小红书链接直分析"
              >
                粘贴评价或社媒链接
              </span>
            </div>
            <button
              type="button"
              class="prim-close"
              title="关闭弹窗 (Esc)"
              aria-label="关闭评价洞察"
              @click="handleClose"
            >
              ×
            </button>
          </header>

          <div class="prim-body">
            <div v-if="result && !formExpanded && !loading" class="prim-collapsed">
              <div class="prim-collapsed__info">
                <span class="prim-pill is-static">{{ useUrlMode ? '链接分析' : activeSourceLabel }}</span>
                <span v-if="productName.trim()" class="prim-collapsed__prod">{{ productName.trim() }}</span>
                <span class="prim-collapsed__meta">
                  {{ useUrlMode ? '社媒链接' : `${inputLineCount} 行文本` }}
                </span>
              </div>
              <div class="prim-collapsed__ops">
                <button type="button" class="prim-btn" @click="formExpanded = true">编辑输入</button>
                <button type="button" class="prim-btn" @click="clearAll">清空重填</button>
              </div>
            </div>

            <form v-else class="prim-form" @submit.prevent="void runAnalyze()">
              <div class="prim-row">
                <div class="prim-sources" role="radiogroup" aria-label="评价来源">
                  <button
                    v-for="opt in SOURCE_OPTIONS"
                    :key="opt.value"
                    type="button"
                    class="prim-pill"
                    :class="{ 'is-active': sourcePlatform === opt.value && !useUrlMode }"
                    :disabled="loading"
                    @click="sourcePlatform = opt.value"
                  >
                    {{ opt.label }}
                  </button>
                </div>

                <div class="prim-tools">
                  <button
                    type="button"
                    class="prim-btn"
                    :disabled="loading"
                    title="填入示例洗衣液买家评价快速体验"
                    @click="fillSample"
                  >
                    试个样例
                  </button>
                  <button
                    v-if="rawInput || productName || result"
                    type="button"
                    class="prim-btn"
                    :disabled="loading"
                    title="清空当前输入与洞察结果"
                    @click="clearAll"
                  >
                    清空
                  </button>
                </div>
              </div>

              <div class="prim-row prim-row--inputs">
                <input
                  v-model="productName"
                  class="prim-input"
                  :disabled="loading"
                  placeholder="商品或主题名（可选，如 帕尼缇娜洗衣液）"
                  title="填写商品名可提升维度识别、宣推选题与合规提醒的贴合度"
                  aria-label="商品或主题名"
                />
                <button
                  type="submit"
                  class="prim-btn prim-btn--primary"
                  :disabled="!canSubmit"
                  title="提炼正负口碑、消费维度、高频 FAQ 与宣推选题 (Ctrl+Enter)"
                >
                  {{ loading ? '分析中…' : '开始分析' }}
                </button>
              </div>

              <textarea
                ref="textareaRef"
                v-model="rawInput"
                class="prim-textarea"
                :rows="result ? 4 : 7"
                :disabled="loading"
                placeholder="粘贴淘宝/京东买家好评差评、自家评论区文本（一行一条），或直接粘贴 B站/抖音/小红书链接…"
                aria-label="评价文本或社媒链接"
                @keydown="onTextareaKeydown"
              />

              <div v-if="detectedSocialLink" class="prim-detect">
                <span>
                  {{ useUrlMode ? '已识别社媒链接，将直接抓取评论并分析' : '当前按纯文本分析粘贴内容' }}
                </span>
                <button
                  type="button"
                  class="prim-link-btn"
                  @click="forceTextMode = !forceTextMode"
                >
                  {{ useUrlMode ? '改按文本分析' : '改按链接抓取' }}
                </button>
              </div>
            </form>

            <div v-if="loading || error || result" class="prim-result">
              <CommentInsightsPanel
                :result="result"
                :loading="loading"
                :error="error"
                retryable
                @retry="void runAnalyze()"
              />
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.prim-mask {
  position: fixed; inset: 0; z-index: 82;
  display: flex; align-items: center; justify-content: center;
  padding: 20px; background: rgba(28, 25, 21, 0.42);
}
.prim-dialog {
  width: min(820px, 100%); max-height: min(88vh, 800px);
  display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid var(--os-border); border-radius: 14px;
  background: var(--gn-card); box-shadow: 0 24px 60px rgba(46, 32, 20, 0.22);
}
.prim-head {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 13px 18px; border-bottom: 1px solid var(--os-border-soft);
}
.prim-head__left { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.prim-title { margin: 0; font-size: 15px; font-weight: 600; color: var(--os-text); }
.prim-subtitle { font-size: 12px; color: var(--os-text-3); }
.prim-close {
  width: 26px; height: 26px; padding: 0; border: none; border-radius: 7px;
  background: transparent; color: var(--os-text-3); font-size: 18px; line-height: 1;
  cursor: pointer; display: grid; place-items: center;
}
.prim-close:hover { background: var(--os-bg-subtle); color: var(--os-text); }

.prim-body {
  flex: 1; min-height: 0; overflow-y: auto; padding: 14px 18px 18px;
  display: flex; flex-direction: column; gap: 14px;
  scrollbar-width: thin; scrollbar-color: transparent transparent;
}
.prim-body:hover { scrollbar-color: rgba(28, 25, 21, 0.16) transparent; }
.prim-body::-webkit-scrollbar { width: 4px; }
.prim-body::-webkit-scrollbar-track { background: transparent; }
.prim-body::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.prim-body:hover::-webkit-scrollbar-thumb { background: rgba(28, 25, 21, 0.16); }

.prim-collapsed {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 8px 11px; border-radius: 9px; background: var(--os-bg-subtle);
}
.prim-collapsed__info { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; }
.prim-collapsed__prod { font-weight: 600; color: var(--os-text); }
.prim-collapsed__meta { color: var(--os-text-3); font-variant-numeric: tabular-nums; }
.prim-collapsed__ops { display: inline-flex; gap: 6px; }

.prim-form { display: flex; flex-direction: column; gap: 9px; }
.prim-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.prim-row--inputs { flex-wrap: nowrap; }
.prim-sources {
  display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 2px;
  border-radius: 8px; background: var(--os-bg-subtle);
}
.prim-pill {
  height: 26px; padding: 0 10px; border: none; border-radius: 6px;
  background: transparent; color: var(--os-text-3); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.prim-pill:hover:not(:disabled) { color: var(--os-text); }
.prim-pill.is-active { background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.prim-pill.is-static { height: auto; padding: 2px 8px; background: var(--gn-card); color: var(--os-text-2); cursor: default; }
.prim-tools { display: inline-flex; align-items: center; gap: 6px; }

.prim-input {
  flex: 1; min-width: 0; height: 32px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--os-bg); color: var(--os-text); font-size: 12.5px; outline: none;
}
.prim-input:focus, .prim-textarea:focus { border-color: var(--os-primary); }

.prim-textarea {
  width: 100%; box-sizing: border-box; padding: 9px 11px; resize: vertical; min-height: 92px; max-height: 260px;
  border: 1px solid var(--os-border); border-radius: 9px;
  background: var(--os-bg); color: var(--os-text); font-family: inherit;
  font-size: 12.5px; line-height: 1.55; outline: none;
}

.prim-btn {
  height: 30px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap; flex: none;
}
.prim-btn:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.prim-btn--primary {
  height: 32px; padding: 0 14px; border-color: transparent;
  background: var(--os-primary); color: #fff; font-weight: 500;
}
.prim-btn--primary:hover:not(:disabled) { background: var(--os-primary-hover); color: #fff; }
.prim-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.prim-detect {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 5px 10px; border-radius: 7px; background: var(--os-bg-subtle);
  font-size: 11.5px; color: var(--os-text-2);
}
.prim-link-btn {
  border: none; background: transparent; padding: 0; color: var(--os-primary);
  font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.prim-link-btn:hover { text-decoration: underline; }

.prim-result { padding-top: 10px; border-top: 1px solid var(--os-border-soft); }

.prim-fade-enter-active, .prim-fade-leave-active { transition: opacity 0.16s ease; }
.prim-fade-enter-from, .prim-fade-leave-to { opacity: 0; }
.prim-fade-enter-active .prim-dialog, .prim-fade-leave-active .prim-dialog { transition: transform 0.16s ease; }
.prim-fade-enter-from .prim-dialog, .prim-fade-leave-to .prim-dialog { transform: translateY(6px) scale(0.99); }
</style>
