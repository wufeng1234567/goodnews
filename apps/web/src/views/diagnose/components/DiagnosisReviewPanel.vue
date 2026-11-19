<script setup lang="ts">
import CollapsibleCard from '@/components/CollapsibleCard.vue'
import {
  DIAGNOSIS_REVIEWER_LABELS,
  DIAGNOSIS_SEVERITY_LABELS,
  type DiagnosisReview
} from '@/api/resources'

defineProps<{
  reviews: DiagnosisReview[]
}>()
</script>

<template>
  <CollapsibleCard
    title="专家审查"
    :subtitle="`${reviews.filter((review) => !review.degraded).length}/${reviews.length} 位专家完成审查`"
    :default-open="true"
  >
    <div class="review">
      <article v-for="review in reviews" :key="review.reviewerId" class="review__item">
        <header class="review__head">
          <strong>{{ DIAGNOSIS_REVIEWER_LABELS[review.reviewerId] }}</strong>
          <span class="review__state" :class="review.degraded ? 'is-failed' : ''">
            {{ review.degraded ? '审查失败' : `${review.findings.length} 条意见` }}
          </span>
          <em>{{ review.durationMs }}ms</em>
        </header>

        <p v-if="review.degraded" class="review__empty">
          该专家本次未返回结果，已跳过，不影响其他结论。
        </p>
        <p v-else-if="review.findings.length === 0" class="review__empty">未发现问题。</p>

        <ul v-else class="review__findings">
          <li v-for="(finding, index) in review.findings" :key="`${review.reviewerId}-${index}`">
            <span class="review__severity" :class="`is-${finding.severity}`">
              {{ DIAGNOSIS_SEVERITY_LABELS[finding.severity] }}
            </span>
            <span class="review__message">{{ finding.message }}</span>
            <em v-if="finding.suggestion">{{ finding.suggestion }}</em>
          </li>
        </ul>
      </article>
    </div>
  </CollapsibleCard>
</template>

<style scoped>
.review {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 4px;
}

.review__item {
  padding: 10px 12px;
  border: 1px solid var(--os-border-soft);
  border-radius: var(--os-radius-sm);
  background: #fffdf8;
}

.review__head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.review__head strong {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--os-text);
}

.review__head em {
  margin-left: auto;
  font-style: normal;
  font-size: 11.5px;
  color: var(--os-text-4);
}

.review__state {
  padding: 1px 7px;
  border-radius: 999px;
  background: #e4f3e8;
  color: #2f6b3a;
  font-size: 11px;
}

.review__state.is-failed {
  background: #f8ecd7;
  color: #9a5b14;
}

.review__empty {
  margin: 6px 0 0;
  color: var(--os-text-4);
  font-size: 12px;
  line-height: 1.6;
}

.review__findings {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.review__findings li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--os-text-2);
}

.review__severity {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  background: #e8ecf2;
  color: #4a5568;
}

.review__severity.is-blocker {
  background: #f6e3de;
  color: #b8422d;
}

.review__severity.is-warning {
  background: #f8ecd7;
  color: #9a5b14;
}

.review__findings em {
  flex-basis: 100%;
  font-style: normal;
  color: var(--os-text-4);
  font-size: 11.5px;
}
</style>