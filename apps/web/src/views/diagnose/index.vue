<script setup lang="ts">
import { computed, ref } from 'vue'
import CopyButton from '@/components/CopyButton.vue'
import EmptyState from '@/components/EmptyState.vue'
import { DIAGNOSIS_TAG_LABELS } from '@/api/resources'
import PointCard from './components/PointCard.vue'
import { useDiagnosis } from './composables/useDiagnosis'

const {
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
  open
} = useDiagnosis()

const TAG_CLASS: Record<string, string> = {
  context_omission: 'is-red',
  stale_content: 'is-amber',
  ai_generated: 'is-slate',
  misleading_image: 'is-purple',
  speech_attribution: 'is-red',
  unverified: 'is-amber',
  no_issue_found: 'is-green'
}

const DOMAIN_STATUS_LABELS: Record<string, string> = {
  ok: '已返回',
  empty: '无结果',
  failed: '失败',
  skipped: '未检索'
}

const showAllPoints = ref(false)

const visiblePoints = computed(() =>
  card.value
    ? showAllPoints.value
      ? card.value.points
      : card.value.points.slice(0, 5)
    : []
)

const hiddenCount = computed(() => Math.max(0, (card.value?.points.length ?? 0) - 5))

const pointsCopyText = computed(() =>
  (card.value?.points ?? [])
    .map((point) => `${point.summary}\n${point.sourceName} ${point.url}`)
    .join('\n\n')
)

const nextStepsText = computed(() =>
  (card.value?.nextSteps ?? []).map((link) => `${link.label} ${link.url}`).join('\n')
)

function pointsByIds(ids: string[]) {
  return (card.value?.points ?? []).filter((point) => ids.includes(point.id))
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString()
}
</script>

<template>
  <section class="diagnose">
    <header class="diagnose__head">
      <h1>信息可信度诊断</h1>
      <p>
        贴一条消息，goodnews 会拆出实体与原子陈述、并行检索国内外来源，输出“谁说了什么”的观点卡片。不做真假二元判断，结论保留“需人工确认”。
      </p>
    </header>

    <div class="diagnose__layout">
      <div class="diagnose__main">
        <form class="diagnose__form" @submit.prevent="diagnose">
          <label class="diagnose__field">
            <span>消息原文</span>
            <textarea
              v-model="text"
              rows="5"
              placeholder="粘贴一条消息，例如：特朗普有说过不支持乌克兰吗？"
            />
          </label>

          <label class="diagnose__field">
            <span>图片链接（可选，最多 4 个，空格分隔）</span>
            <input v-model="imageUrls" placeholder="https://.../a.jpg https://.../b.jpg" />
          </label>

          <div class="diagnose__actions">
            <button type="submit" :disabled="loading">
              {{ loading ? '诊断中…' : '开始诊断' }}
            </button>
            <span v-if="loading" class="diagnose__hint">
              正在抽取实体、并行检索多个域并生成观点卡片，通常 8–20 秒
            </span>
          </div>
        </form>

        <p v-if="error" class="diagnose__error">{{ error }}</p>

        <EmptyState
          v-if="!card && !loading"
          title="还没有诊断结果"
          description="粘贴一条消息后点“开始诊断”，这里会生成诊断卡。"
        />

        <article v-if="card" class="card">
          <header class="card__head">
            <div class="card__headline">
              <h2>{{ card.headline }}</h2>
              <CopyButton :text="card.headline" label="复制结论" />
            </div>
            <span v-if="card.needsHumanReview" class="card__review">需人工确认</span>
          </header>

          <p class="understanding">{{ card.understanding }}</p>

          <div class="domains">
            <span
              v-for="domain in card.domains"
              :key="domain.key"
              class="domain"
              :class="`is-${domain.status}`"
            >
              {{ domain.label }}
              <em>
                {{
                  domain.status === 'ok'
                    ? `${domain.resultCount} 条`
                    : DOMAIN_STATUS_LABELS[domain.status]
                }}
              </em>
            </span>
          </div>

          <p v-if="card.uncoveredDomains.length > 0" class="uncovered">
            未覆盖：{{ card.uncoveredDomains.join('；') }}
          </p>

          <div class="card__tags">
            <div v-for="tag in card.tags" :key="tag" class="tag" :class="TAG_CLASS[tag]">
              <span>{{ DIAGNOSIS_TAG_LABELS[tag] }}</span>
              <em v-if="feedback[tag]">
                {{ feedback[tag] === 'confirmed' ? '已确认' : '已标记误报' }}
              </em>
              <template v-else>
                <button type="button" title="确认这个标签" @click="rate(tag, 'confirmed')">
                  确认
                </button>
                <button type="button" title="标记为误报" @click="rate(tag, 'false_positive')">
                  误报
                </button>
              </template>
            </div>
          </div>

          <section v-if="card.contradictions.length > 0" class="block">
            <h3>矛盾观点（并列，不裁决）</h3>
            <div class="columns">
              <div v-for="group in card.contradictions" :key="group.label" class="column">
                <h4>{{ group.label }}</h4>
                <PointCard
                  v-for="point in pointsByIds(group.pointIds)"
                  :key="point.id"
                  :point="point"
                  :feedback="pointFeedback[point.id]"
                  @feedback="(verdict) => ratePoint(point.id, verdict)"
                />
              </div>
            </div>
          </section>

          <section v-else class="block">
            <div class="block__head">
              <h3>观点卡片（{{ card.points.length }}）</h3>
              <CopyButton :text="pointsCopyText" label="复制观点" />
            </div>

            <p v-if="card.points.length === 0" class="muted">未检索到可展示的观点。</p>

            <PointCard
              v-for="point in visiblePoints"
              :key="point.id"
              :point="point"
              :feedback="pointFeedback[point.id]"
              @feedback="(verdict) => ratePoint(point.id, verdict)"
            />

            <button
              v-if="hiddenCount > 0 && !showAllPoints"
              type="button"
              class="more-btn"
              @click="showAllPoints = true"
            >
              查看更多 {{ hiddenCount }} 条
            </button>
          </section>

          <section v-if="card.notFound.length > 0" class="block">
            <h3>未找到的部分</h3>
            <ul class="steps">
              <li v-for="item in card.notFound" :key="item">{{ item }}</li>
            </ul>
          </section>

          <section class="block">
            <div class="block__head">
              <h3>待核实线索</h3>
              <CopyButton :text="nextStepsText" label="复制线索" />
            </div>
            <div class="links">
              <a
                v-for="link in card.nextSteps"
                :key="link.url"
                :href="link.url"
                target="_blank"
                rel="noopener noreferrer"
              >
                {{ link.label }}
              </a>
            </div>
          </section>

          <details class="block">
            <summary class="folded__summary">检索摘要（实体、原子陈述、检测器）</summary>
            <div class="folded">
              <p class="folded__label">实体</p>
              <div class="chips">
                <span v-for="entity in card.entities" :key="entity.id" class="chip">
                  {{ entity.name }}
                </span>
              </div>

              <p class="folded__label">原子陈述</p>
              <ol class="claims">
                <li v-for="claim in card.claims" :key="claim.id">{{ claim.text }}</li>
              </ol>

              <p class="folded__label">检测器状态</p>
              <ul class="detectors-list">
                <li v-for="detector in card.detectors" :key="detector.key">
                  <code>{{ detector.key }}</code> · {{ detector.status }} ·
                  {{ detector.durationMs }}ms
                  <span v-if="detector.message"> · {{ detector.message }}</span>
                </li>
              </ul>
            </div>
          </details>
        </article>
      </div>

      <aside class="diagnose__history">
        <h2>最近诊断</h2>
        <p v-if="history.length === 0" class="muted">还没有记录</p>
        <button
          v-for="item in history"
          :key="item.id"
          type="button"
          class="history-item"
          @click="open(item)"
        >
          <strong>{{ item.headline }}</strong>
          <span>{{ formatTime(item.createdAt) }}</span>
        </button>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.diagnose {
  padding: 24px clamp(16px, 3vw, 40px);
  max-width: 1180px;
  margin: 0 auto;
}

.diagnose__head h1 {
  margin: 0 0 6px;
  font-size: 20px;
  font-weight: 600;
  color: var(--os-text);
}

.diagnose__head p {
  margin: 0 0 18px;
  max-width: 760px;
  color: var(--os-text-3);
  font-size: 13px;
  line-height: 1.7;
}

.diagnose__layout {
  display: flex;
  gap: 20px;
  align-items: flex-start;
}

.diagnose__main {
  flex: 1;
  min-width: 0;
}

.diagnose__form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius);
  background: var(--gn-card);
}

.diagnose__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  color: var(--os-text-3);
}

.diagnose__field textarea,
.diagnose__field input {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius-sm);
  background: #fffdf8;
  color: var(--os-text);
  font-size: 13px;
  line-height: 1.6;
  outline: none;
  resize: vertical;
}

.diagnose__field textarea:focus,
.diagnose__field input:focus {
  border-color: var(--dsw-static-neutral-bluish-400);
}

.diagnose__actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.diagnose__actions button {
  border: none;
  border-radius: var(--os-radius-sm);
  background: var(--os-primary);
  color: #fff;
  padding: 9px 18px;
  font-size: 13px;
  font-weight: 500;
}

.diagnose__actions button:disabled {
  opacity: 0.6;
}

.diagnose__hint {
  font-size: 12px;
  color: var(--os-text-4);
}

.diagnose__error {
  margin: 12px 0 0;
  color: var(--os-danger);
  font-size: 13px;
}

.card {
  margin-top: 16px;
  padding: 20px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius);
  background: var(--gn-card);
}

.card__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.card__head h2 {
  margin: 0;
  font-size: 17px;
  line-height: 1.5;
  color: var(--os-text);
}

.card__headline {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 8px;
}

.card__review {
  flex: none;
  padding: 3px 9px;
  border-radius: 999px;
  background: #f8ecd7;
  color: #9a5b14;
  font-size: 11px;
  white-space: nowrap;
}

.understanding {
  margin: 0 0 10px;
  padding: 10px 12px;
  border-radius: var(--os-radius-sm);
  background: var(--os-bg-subtle);
  color: var(--os-text-2);
  font-size: 13px;
  line-height: 1.6;
}

.domains {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.domain {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--os-bg-subtle);
  color: var(--os-text-3);
  font-size: 11px;
}

.domain em {
  margin-left: 4px;
  font-style: normal;
  color: var(--os-text-4);
}

.domain.is-ok {
  background: #e4f3e8;
  color: #2f6b3a;
}

.domain.is-empty,
.domain.is-skipped {
  background: #f8ecd7;
  color: #9a5b14;
}

.domain.is-failed {
  background: #f6e3de;
  color: #b8422d;
}

.uncovered {
  margin: 0 0 12px;
  color: var(--os-text-4);
  font-size: 11.5px;
  line-height: 1.6;
}

.card__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
}

.tag {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px 4px 10px;
  border-radius: 999px;
  font-size: 12px;
}

.tag button {
  border: none;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.7);
  color: inherit;
  padding: 2px 7px;
  font-size: 11px;
}

.tag em {
  font-style: normal;
  font-size: 11px;
  opacity: 0.8;
}

.tag.is-red {
  background: #f6e3de;
  color: #b8422d;
}

.tag.is-amber {
  background: #f8ecd7;
  color: #9a5b14;
}

.tag.is-slate {
  background: #e8ecf2;
  color: #4a5568;
}

.tag.is-purple {
  background: #efe6f5;
  color: #6b4b8a;
}

.tag.is-green {
  background: #e4f3e8;
  color: #2f6b3a;
}

.block {
  margin-top: 18px;
}

.block h3 {
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--os-text-2);
}

.block__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.block__head h3 {
  margin: 0;
}

.muted {
  margin: 0;
  color: var(--os-text-4);
  font-size: 12px;
  line-height: 1.6;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chip {
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--os-bg-subtle);
  color: var(--os-text-2);
  font-size: 12px;
}

.claims {
  margin: 0;
  padding-left: 20px;
  color: var(--os-text-2);
  font-size: 13px;
  line-height: 1.8;
}

.steps {
  margin: 0;
  padding-left: 20px;
  color: var(--os-text-2);
  font-size: 13px;
  line-height: 1.8;
}

.links {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.links a {
  color: var(--os-primary);
  font-size: 12px;
  text-decoration: none;
}

.links a:hover {
  text-decoration: underline;
}

.columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.column h4 {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--os-text-2);
}

.more-btn {
  margin-top: 10px;
  padding: 6px 12px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius-sm);
  background: transparent;
  color: var(--os-text-3);
  font-size: 12px;
  cursor: pointer;
}

.folded__summary {
  cursor: pointer;
  font-size: 12px;
  color: var(--os-text-3);
}

.folded__label {
  margin: 12px 0 6px;
  font-size: 12px;
  color: var(--os-text-4);
}

.detectors-list {
  margin: 0;
  padding-left: 18px;
  color: var(--os-text-3);
  font-size: 12px;
  line-height: 1.7;
}

.detectors-list code {
  color: var(--os-text-2);
}

.diagnose__history {
  flex: none;
  width: 260px;
  padding: 14px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius);
  background: var(--gn-card);
}

.diagnose__history h2 {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 600;
}

.history-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  padding: 8px 9px;
  border: none;
  border-radius: var(--os-radius-sm);
  background: transparent;
  color: var(--os-text-2);
  text-align: left;
}

.history-item:hover {
  background: var(--os-bg-hover);
}

.history-item strong {
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.history-item span {
  font-size: 11px;
  color: var(--os-text-4);
}

@media (max-width: 960px) {
  .diagnose__layout {
    flex-direction: column;
  }

  .diagnose__history {
    width: 100%;
  }
}

@media (max-width: 720px) {
  .columns {
    grid-template-columns: 1fr;
  }
}
</style>