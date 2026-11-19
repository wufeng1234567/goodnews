<script setup lang="ts">
import CollapsibleCard from '@/components/CollapsibleCard.vue'
import WikiCard from './WikiCard.vue'
import {
  DIAGNOSIS_REVIEWER_LABELS,
  DIAGNOSIS_SEVERITY_LABELS,
  type DiagnosisReview
} from '@/api/resources'
import type { UiBlock } from '@/types/agent'

const emit = defineEmits<{
  (event: 'action', actionId: string, block: UiBlock): void
}>()

defineProps<{
  block: UiBlock
}>()

function hotMissing(block: UiBlock): boolean {
  const warnings = (block.payload.warnings as string[] | undefined) ?? []
  return warnings.includes('keyword_not_in_hot_board')
}

const DIMENSION_LABEL: Record<string, string> = {
  source_transparency: '来源透明度',
  evidence_support: '证据支撑',
  timeliness: '时效性',
  completeness: '完整度',
  stance_emotion: '立场与情绪',
  propagation_quality: '传播质量'
}

const FACT_LABEL: Record<string, string> = {
  supported: '有证据支持',
  partially_supported: '部分有证据',
  insufficient: '证据不足',
  conflicting: '存在矛盾',
  unverifiable: '无法核实',
  opinion: '观点/预测'
}

type EvaluationPayload = {
  evaluation: {
    factStatus: string
    overall: number | null
    confidence: number | null
    summary: string
    limitations: string[]
    warnings: string[]
    dimensions: Array<{
      key: string
      score: number | null
      status: string
      label?: string
      elements: Array<{ id: string; met: boolean }>
    }>
  }
}

function asEvaluation(payload: Record<string, unknown>): EvaluationPayload['evaluation'] {
  return payload.evaluation as EvaluationPayload['evaluation']
}

type DiagnosisCardPayload = {
  headline: string
  understanding: string
  points: Array<{ id: string; summary: string; sourceName: string; url: string }>
  evidence: Array<{ id: string; origin?: string }>
}

function asDiagnosisCard(payload: Record<string, unknown>): DiagnosisCardPayload {
  return payload.card as DiagnosisCardPayload
}

function hotSourcePartial(block: UiBlock): boolean {
  const warnings = (block.payload.warnings as string[] | undefined) ?? []
  return warnings.includes('hot_source_partial')
}

function extraEvidence(block: UiBlock, origin: 'reviewer' | 'previous'): number {
  return asDiagnosisCard(block.payload).evidence.filter((item) => item.origin === origin).length
}

function asReview(payload: Record<string, unknown>): DiagnosisReview {
  return payload.review as DiagnosisReview
}


function factLabel(status: string): string {
  return FACT_LABEL[status] ?? status
}
</script>

<template>
  <div class="block">
    <!-- answer -->
    <p v-if="block.type === 'answer'" class="block__text">
      {{ String(block.payload.text ?? '') }}
    </p>

    <!-- error -->
    <div v-else-if="block.type === 'error'" class="block__error" role="alert">
      <strong>{{ String(block.payload.code ?? 'ERROR') }}</strong>
      <span>{{ String(block.payload.message ?? '') }}</span>
    </div>

    <!-- comment table -->
    <CollapsibleCard
      v-else-if="block.type === 'comment_table'"
      title="评论采集结果"
      :subtitle="`共 ${Number(block.payload.total ?? 0)} 条`"
    >
      <template #actions>
        <button
          v-for="action in block.actions"
          :key="action.id"
          type="button"
          class="block__btn"
          @click.stop="emit('action', action.id, block)"
        >
          {{ action.label }}
        </button>
      </template>
      <div class="block__table-wrap">
        <table class="block__table">
          <thead>
            <tr>
              <th>点赞</th>
              <th>回复</th>
              <th>内容</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in (block.payload.rows as Array<Record<string, unknown>>) ?? []"
              :key="String(row.id)"
            >
              <td>{{ row.likes }}</td>
              <td>{{ row.replies }}</td>
              <td class="block__cell-text">{{ row.text }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </CollapsibleCard>

    <!-- hot list -->
    <CollapsibleCard
      v-else-if="block.type === 'hot_list'"
      :title="`热搜 · ${String(block.payload.keyword ?? '')}`"
    >
      <p v-if="hotMissing(block)" class="block__hint">
        当前热搜没有与「{{ block.payload.keyword }}」相关的内容。
      </p>
      <template v-else>
        <ul class="block__list">
          <li
            v-for="(item, index) in (block.payload.items as Array<Record<string, unknown>>) ?? []"
            :key="index"
          >
            <a :href="String(item.url)" target="_blank" rel="noreferrer">
              {{ item.title }}
            </a>
            <p>{{ item.source }} · {{ item.publishedAt ?? '时间未知' }}</p>
          </li>
        </ul>
        <p v-if="hotSourcePartial(block)" class="block__hint">
          部分来源这次没有获取到，以下只展示已取到的榜单。
        </p>
      </template>
    </CollapsibleCard>

    <!-- reviewer card -->
    <CollapsibleCard
      v-else-if="block.type === 'review_card'"
      :title="`复核 · ${DIAGNOSIS_REVIEWER_LABELS[asReview(block.payload).reviewerId]}`"
      :subtitle="
        asReview(block.payload).degraded
          ? '这次没有返回结果'
          : `${asReview(block.payload).findings.length} 条提示`
      "
      :default-open="false"
    >
      <div class="review-block">
        <p v-if="asReview(block.payload).degraded" class="block__text">
          这一项这次没有返回结果，已跳过，不影响其他部分。
        </p>
        <p v-else-if="asReview(block.payload).findings.length === 0" class="block__text">
          没有发现问题。
        </p>
        <ul v-else class="review-block__list">
          <li v-for="(finding, index) in asReview(block.payload).findings" :key="index">
            <span class="review-block__severity" :class="`is-${finding.severity}`">
              {{ DIAGNOSIS_SEVERITY_LABELS[finding.severity] }}
            </span>
            <span>{{ finding.message }}</span>
            <em v-if="finding.suggestion">{{ finding.suggestion }}</em>
          </li>
        </ul>
      </div>
    </CollapsibleCard>

    <!-- wiki card -->
    <WikiCard v-else-if="block.type === 'wiki_card'" :payload="block.payload" />

    <!-- diagnosis card -->
    <CollapsibleCard
      v-else-if="block.type === 'diagnosis_card'"
      title="信息分析"
      :subtitle="asDiagnosisCard(block.payload).headline"
    >
      <div class="diag">
        <p class="block__text">{{ asDiagnosisCard(block.payload).understanding }}</p>
        <p class="diag__meta">
          要点 {{ asDiagnosisCard(block.payload).points.length }} 条 · 来源
          {{ asDiagnosisCard(block.payload).evidence.length }} 条
          <span v-if="extraEvidence(block, 'reviewer') > 0">
            · 含补搜 {{ extraEvidence(block, 'reviewer') }} 条
          </span>
          <span v-if="extraEvidence(block, 'previous') > 0">
            · 沿用上次 {{ extraEvidence(block, 'previous') }} 条
          </span>
        </p>
        <ul class="diag__points">
          <li
            v-for="point in asDiagnosisCard(block.payload).points.slice(0, 5)"
            :key="point.id"
          >
            <a :href="point.url" target="_blank" rel="noopener noreferrer">{{ point.summary }}</a>
            <em>{{ point.sourceName }}</em>
          </li>
        </ul>
      </div>
    </CollapsibleCard>

    <!-- evaluation card -->
    <CollapsibleCard
      v-else-if="block.type === 'evaluation_card'"
      title="信息质量评价"
      :subtitle="factLabel(asEvaluation(block.payload).factStatus)"
    >
      <template #actions>
        <button
          v-for="action in block.actions"
          :key="action.id"
          type="button"
          class="block__btn"
          @click.stop="emit('action', action.id, block)"
        >
          {{ action.label }}
        </button>
      </template>
      <p class="block__summary">{{ asEvaluation(block.payload).summary }}</p>
      <div class="block__score">
        <span>辅助总分</span>
        <strong>{{ asEvaluation(block.payload).overall ?? '—' }}</strong>
        <span class="block__hint">不代表真伪判断</span>
      </div>
      <ul class="block__dims">
        <li
          v-for="dimension in asEvaluation(block.payload).dimensions"
          :key="dimension.key"
          class="block__dim"
        >
          <span class="block__dim-name">{{ DIMENSION_LABEL[dimension.key] ?? dimension.key }}</span>
          <span class="block__bar">
            <span
              class="block__bar-fill"
              :style="{ width: `${dimension.score === null ? 0 : dimension.score}%` }"
            />
          </span>
          <span class="block__dim-value">
            {{ dimension.score === null ? '无法评估' : dimension.score }}
          </span>
        </li>
      </ul>
      <p v-if="asEvaluation(block.payload).limitations.length > 0" class="block__hint">
        局限：{{ asEvaluation(block.payload).limitations.join('、') }}
      </p>
    </CollapsibleCard>

    <!-- export card -->
    <CollapsibleCard
      v-else-if="block.type === 'export_card'"
      title="导出任务"
      :subtitle="String(block.payload.status ?? 'queued')"
    >
      <template #actions>
        <button
          v-for="action in block.actions"
          :key="action.id"
          type="button"
          class="block__btn"
          @click.stop="emit('action', action.id, block)"
        >
          {{ action.label }}
        </button>
      </template>
      <p class="block__hint">格式：{{ String(block.payload.format ?? '') }}</p>
    </CollapsibleCard>

    <!-- source list -->
    <CollapsibleCard
      v-else-if="block.type === 'source_list'"
      :title="String(block.payload.title ?? '结果')"
      :subtitle="`共 ${Number(block.payload.total ?? 0)} 条`"
    >
      <ul class="block__list">
        <li
          v-for="(item, index) in (block.payload.items as Array<Record<string, unknown>>) ?? []"
          :key="index"
        >
          <a v-if="item.sourceUrl" :href="String(item.sourceUrl)" target="_blank" rel="noreferrer">
            {{ item.title ?? '未命名' }}
          </a>
          <span v-else>{{ item.title ?? '未命名' }}</span>
          <p>{{ item.platform ?? '通用' }} · {{ item.createdAt }}</p>
        </li>
      </ul>
    </CollapsibleCard>

    <!-- progress / tool_status / confirm -->
    <div
      v-else-if="['progress', 'tool_status', 'confirm'].includes(block.type)"
      class="block__status"
    >
      <span class="block__dot" />
      {{ String(block.payload.message ?? block.payload.label ?? '处理中') }}
    </div>

    <!-- unknown fallback -->
    <pre v-else class="block__fallback">{{ block.payload }}</pre>
  </div>
</template>

<style scoped>
.block {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.block__text {
  margin: 0;
  white-space: pre-wrap;
  line-height: 1.7;
}

.block__error {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-3) var(--space-4);
  border: 1px solid color-mix(in srgb, var(--color-danger) 35%, transparent);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-danger) 8%, transparent);
  color: var(--color-danger);
  font-size: var(--font-sm);
}

.block__card {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  padding: var(--space-4);
}

.block__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin-bottom: var(--space-3);
}

.block__head h3 {
  margin: 0;
  font-size: var(--font-md);
}

.block__head p {
  margin: 2px 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.block__badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-primary-weak);
  color: var(--color-primary);
  font-size: var(--font-xs);
}

.block__table-wrap {
  max-height: 320px;
  overflow: auto;
}

.block__table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--font-sm);
}

.block__table th,
.block__table td {
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
  text-align: left;
  vertical-align: top;
}

.block__table th {
  color: var(--color-text-tertiary);
  font-weight: 500;
  position: sticky;
  top: 0;
  background: var(--color-surface);
}

.block__cell-text {
  white-space: pre-wrap;
}

.block__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.block__list li {
  border-bottom: 1px dashed var(--color-border);
  padding-bottom: var(--space-2);
}

.block__list li:last-child {
  border-bottom: none;
}

.block__list a {
  font-weight: 500;
}

.block__list p {
  margin: 2px 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.block__summary {
  margin: 0 0 var(--space-3);
  white-space: pre-wrap;
}

.block__score {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  margin-bottom: var(--space-3);
  font-size: var(--font-sm);
  color: var(--color-text-secondary);
}

.block__score strong {
  font-size: var(--font-2xl);
  color: var(--color-text);
}

.block__dims {
  list-style: none;
  margin: 0 0 var(--space-3);
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.block__dim {
  display: grid;
  grid-template-columns: 96px 1fr 64px;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--font-xs);
}

.block__dim-name {
  color: var(--color-text-secondary);
}

.block__bar {
  height: 6px;
  border-radius: 999px;
  background: var(--color-surface-alt);
  overflow: hidden;
}

.block__bar-fill {
  display: block;
  height: 100%;
  background: var(--color-primary);
}

.block__dim-value {
  text-align: right;
  color: var(--color-text-secondary);
}

.block__hint {
  margin: var(--space-2) 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.block__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-3);
}

.block__btn {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  padding: 6px 10px;
  font-size: var(--font-xs);
  color: var(--color-text-secondary);
}

.block__btn:hover {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.block__status {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--color-text-secondary);
  font-size: var(--font-xs);
}

.block__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-primary);
  animation: pulse 1.2s infinite ease-in-out;
}

.block__fallback {
  margin: 0;
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--color-surface-alt);
  font-size: var(--font-xs);
  white-space: pre-wrap;
  word-break: break-all;
}

.diag {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.diag__meta {
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.diag__points {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--font-sm);
}

.diag__points li {
  line-height: 1.6;
}

.diag__points a {
  color: var(--color-text);
  text-decoration: none;
}

.diag__points a:hover {
  color: var(--color-primary);
}

.diag__points em {
  margin-left: 6px;
  font-style: normal;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.review-block__list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: var(--font-sm);
}

.review-block__list li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  line-height: 1.6;
}

.review-block__severity {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  background: #e8ecf2;
  color: #4a5568;
}

.review-block__severity.is-blocker {
  background: #f6e3de;
  color: #b8422d;
}

.review-block__severity.is-warning {
  background: #f8ecd7;
  color: #9a5b14;
}

.review-block__list em {
  flex-basis: 100%;
  font-style: normal;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}


@keyframes pulse {
  0%,
  100% {
    opacity: 0.35;
  }
  50% {
    opacity: 1;
  }
}
</style>
