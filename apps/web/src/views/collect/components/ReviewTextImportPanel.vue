<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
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
  { value: 'bilibili', label: 'B站' },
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

const sourcePlatform = ref<CommentInsightSourcePlatform>('taobao')
const productName = ref('')
const rawText = ref('')
const loading = ref(false)
const error = ref<string | null>(null)
const result = ref<CommentInsightsResult | null>(null)
const textareaRef = ref<HTMLTextAreaElement | null>(null)

let controller: AbortController | null = null

const validLineCount = computed(
  () => rawText.value.split(/\r?\n/).filter((line) => line.trim().length > 0).length
)

const canSubmit = computed(() => !loading.value && rawText.value.trim().length > 0)

onBeforeUnmount(() => {
  controller?.abort()
})

function fillSample() {
  sourcePlatform.value = 'taobao'
  productName.value = SAMPLE_PRODUCT
  rawText.value = SAMPLE_REVIEWS
  error.value = null
  void nextTick(() => textareaRef.value?.focus())
}

function clearAll() {
  controller?.abort()
  controller = null
  loading.value = false
  productName.value = ''
  rawText.value = ''
  error.value = null
  result.value = null
  void nextTick(() => textareaRef.value?.focus())
}

async function runAnalyze() {
  const trimmed = rawText.value.trim()
  if (!trimmed || loading.value) return
  controller?.abort()
  const current = new AbortController()
  controller = current
  loading.value = true
  error.value = null

  const cleanProduct = productName.value.trim()
  try {
    const res = await analyzeCommentInsights(
      {
        rawText: trimmed,
        sourcePlatform: sourcePlatform.value,
        ...(cleanProduct ? { productName: cleanProduct } : {}),
        category: 'auto'
      },
      { signal: current.signal }
    )
    if (current.signal.aborted) return
    result.value = res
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
  <section class="rti">
    <form class="rti-card" @submit.prevent="void runAnalyze()">
      <div class="rti-row">
        <div class="rti-sources" role="radiogroup" aria-label="评价来源">
          <button
            v-for="opt in SOURCE_OPTIONS"
            :key="opt.value"
            type="button"
            class="rti-pill"
            :class="{ 'is-active': sourcePlatform === opt.value }"
            :disabled="loading"
            @click="sourcePlatform = opt.value"
          >
            {{ opt.label }}
          </button>
        </div>

        <div class="rti-tools">
          <button
            type="button"
            class="rti-btn"
            :disabled="loading"
            title="填入帕尼缇娜香氛洗衣液样例评价"
            @click="fillSample"
          >
            试个样例
          </button>
          <button
            type="button"
            class="rti-btn"
            :disabled="loading || (!rawText && !productName && !result)"
            title="清空输入与分析结果"
            @click="clearAll"
          >
            清空
          </button>
        </div>
      </div>

      <div class="rti-row rti-row--inputs">
        <input
          v-model="productName"
          class="rti-input"
          :disabled="loading"
          placeholder="商品名或主题（可选，如 帕尼缇娜香氛洗衣液）"
          aria-label="商品名或主题"
        />
        <button
          type="submit"
          class="rti-btn rti-btn--primary"
          :disabled="!canSubmit"
          title="提炼正负口碑、消费维度、高频 FAQ 与宣推选题 (Ctrl+Enter)"
        >
          {{ loading ? '分析中…' : '开始分析' }}
        </button>
      </div>

      <textarea
        ref="textareaRef"
        v-model="rawText"
        class="rti-textarea"
        :rows="result ? 5 : 8"
        :disabled="loading"
        placeholder="粘贴网页评价文本（一行一条），或 DevTools Network 抓包 JSON（自动提取热评/追评/赞数）…"
        aria-label="评价文本"
        @keydown="onTextareaKeydown"
      />

      <div class="rti-meta">
        <span>有效行数：{{ validLineCount }} 条</span>
        <span>Ctrl+Enter 快速分析</span>
      </div>
    </form>

    <div v-if="loading || error || result" class="rti-result">
      <CommentInsightsPanel
        :result="result"
        :loading="loading"
        :error="error"
        retryable
        @retry="void runAnalyze()"
      />
    </div>
    <p v-else class="rti-empty">
      支持直接粘贴网页评价文本或浏览器 DevTools Network 抓包 JSON（自动提取热评/追评/赞数），零风控生成口碑拆解与选题。
    </p>
  </section>
</template>

<style scoped>
.rti { display: flex; flex-direction: column; gap: 12px; }
.rti-card {
  display: flex; flex-direction: column; gap: 9px; padding: 13px 15px;
  border: 1px solid var(--os-border-soft); border-radius: 10px; background: var(--gn-card);
}
.rti-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.rti-row--inputs { flex-wrap: nowrap; }
.rti-sources {
  display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 2px;
  border-radius: 8px; background: var(--os-bg-subtle);
}
.rti-pill {
  height: 26px; padding: 0 10px; border: none; border-radius: 6px;
  background: transparent; color: var(--os-text-3); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.rti-pill:hover:not(:disabled) { color: var(--os-text); }
.rti-pill.is-active { background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.rti-tools { display: inline-flex; align-items: center; gap: 6px; }
.rti-input {
  flex: 1; min-width: 0; height: 34px; padding: 0 11px;
  border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--os-bg); color: var(--os-text); font-size: 12.5px; outline: none;
}
.rti-input:focus, .rti-textarea:focus { border-color: var(--os-primary); }
.rti-textarea {
  width: 100%; box-sizing: border-box; padding: 9px 11px; resize: vertical; min-height: 110px; max-height: 300px;
  border: 1px solid var(--os-border); border-radius: 9px;
  background: var(--os-bg); color: var(--os-text); font-family: inherit;
  font-size: 12.5px; line-height: 1.55; outline: none;
}
.rti-btn {
  height: 30px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap; flex: none;
}
.rti-btn:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.rti-btn--primary {
  height: 34px; padding: 0 14px; border-color: transparent;
  background: var(--os-primary); color: #fff; font-weight: 500;
}
.rti-btn--primary:hover:not(:disabled) { background: var(--os-primary-hover); color: #fff; }
.rti-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.rti-meta {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 11.5px; color: var(--os-text-3); font-variant-numeric: tabular-nums;
}
.rti-result {
  padding: 13px 15px; border: 1px solid var(--os-border-soft);
  border-radius: 10px; background: var(--gn-card);
}
.rti-empty { margin: 16px 0; text-align: center; font-size: 12.5px; color: var(--os-text-4); }
</style>
