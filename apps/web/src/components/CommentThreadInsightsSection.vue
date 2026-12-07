<script setup lang="ts">
import { computed } from 'vue'
import type { CommentHotVoiceSummary, CommentThreadDebateItem } from '@/api/resources'

const props = defineProps<{
  hotVoice?: CommentHotVoiceSummary
  threadDebates?: CommentThreadDebateItem[]
}>()

const STANCE_LABEL: Record<CommentThreadDebateItem['rootStance'], string> = {
  praise: '夸赞',
  complaint: '吐槽',
  question: '追问',
  neutral: '中立'
}

const debates = computed(() => props.threadDebates ?? [])
const hasContent = computed(() => Boolean(props.hotVoice) || debates.value.length > 0)

function pctWidth(pct: number): string {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)))
  return `${clamped}%`
}
</script>

<template>
  <div v-if="hasContent" class="cti">
    <section v-if="hotVoice" class="cti-voice" aria-label="热度加权声量对比">
      <div class="cti-voice__head">
        <strong class="cti-title">热度加权声量</strong>
        <span class="cti-meta">
          总赞 {{ hotVoice.totalLikes }} · 父评 {{ hotVoice.parentEffectiveCount }} · 楼中楼
          {{ hotVoice.replyEffectiveCount }}
        </span>
      </div>

      <div class="cti-bar" aria-hidden="true">
        <span class="is-praise" :style="{ width: pctWidth(hotVoice.likeWeightedPraisePct) }" />
        <span
          class="is-complaint"
          :style="{ width: pctWidth(hotVoice.likeWeightedComplaintPct) }"
        />
      </div>

      <div class="cti-voice__nums">
        <span class="cti-num is-praise">
          点赞加权好评 <strong>{{ hotVoice.likeWeightedPraisePct }}%</strong>
        </span>
        <span class="cti-num is-complaint">
          点赞加权吐槽 <strong>{{ hotVoice.likeWeightedComplaintPct }}%</strong>
        </span>
        <span class="cti-num is-raw">
          原始条数：好评 {{ hotVoice.countPraisePct }}% / 吐槽 {{ hotVoice.countComplaintPct }}%
        </span>
      </div>

      <div v-if="hotVoice.sentimentInverted" class="cti-alert" role="alert">
        ⚠️ 口碑倒挂预警：{{
          hotVoice.inversionNote || '表面评论条数与高赞声量存在明显倒挂，请重点核查高赞吐槽与楼中楼反转'
        }}
      </div>
    </section>

    <section v-if="debates.length > 0" class="cti-debates" aria-label="父评与楼中楼交锋">
      <header class="cti-debates__head">
        <strong class="cti-title">父评 × 楼中楼交锋</strong>
        <span class="cti-count">{{ debates.length }}</span>
      </header>

      <div class="cti-cards">
        <article v-for="item in debates" :key="item.rootId" class="cti-card">
          <div class="cti-card__top">
            <span class="cti-kind" :class="`is-${item.kind}`">{{ item.kindLabel }}</span>
            <span class="cti-stance" :class="`is-${item.rootStance}`">
              父评·{{ STANCE_LABEL[item.rootStance] }}
            </span>
            <span class="cti-meta cti-meta--right">
              {{ item.rootLikeCount }} 赞 · {{ item.rootReplyCount }} 回复
            </span>
          </div>

          <p class="cti-root">{{ item.rootText }}</p>

          <div v-if="item.topReplies.length > 0" class="cti-replies">
            <div v-for="rep in item.topReplies.slice(0, 2)" :key="rep.id" class="cti-reply">
              <span class="cti-arrow" aria-hidden="true">↳</span>
              <span class="cti-stance is-mini" :class="`is-${rep.stance}`">
                {{ STANCE_LABEL[rep.stance] }}
              </span>
              <span class="cti-reply__text">{{ rep.text }}</span>
              <span class="cti-meta">{{ rep.likeCount }} 赞</span>
            </div>
          </div>

          <p v-if="item.takeaway" class="cti-takeaway">结论：{{ item.takeaway }}</p>
        </article>
      </div>
    </section>
  </div>
</template>

<style scoped>
.cti { display: flex; flex-direction: column; gap: 9px; min-width: 0; }

.cti-voice {
  padding: 9px 11px; border-radius: 8px; border: 1px solid var(--os-border-soft);
  background: var(--gn-card); display: flex; flex-direction: column; gap: 6px;
}
.cti-voice__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.cti-title { font-size: 12px; font-weight: 600; color: var(--os-text-2); }
.cti-meta { font-size: 11px; color: var(--os-text-3); font-variant-numeric: tabular-nums; white-space: nowrap; }
.cti-meta--right { margin-left: auto; }

.cti-bar {
  display: flex; height: 7px; border-radius: 999px; overflow: hidden;
  background: var(--os-bg-subtle);
}
.cti-bar span { display: block; height: 100%; }
.cti-bar .is-praise { background: var(--os-success); }
.cti-bar .is-complaint { background: var(--os-danger); }

.cti-voice__nums { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; font-size: 11.5px; }
.cti-num.is-praise { color: var(--os-success); }
.cti-num.is-complaint { color: var(--os-danger); }
.cti-num.is-raw { color: var(--os-text-3); margin-left: auto; font-size: 11px; }

.cti-alert {
  padding: 7px 10px; border-radius: 7px;
  border: 1px solid color-mix(in srgb, var(--os-danger) 35%, transparent);
  background: linear-gradient(90deg, var(--dsw-static-red-50), var(--dsw-static-amber-100));
  color: var(--os-danger); font-size: 12px; font-weight: 600; line-height: 1.45;
}

.cti-debates { display: flex; flex-direction: column; gap: 6px; }
.cti-debates__head { display: flex; align-items: center; gap: 6px; padding: 2px 2px 0; }
.cti-count {
  padding: 0 6px; border-radius: 999px; background: var(--os-bg-subtle);
  color: var(--os-text-3); font-size: 10.5px; font-weight: 600;
}
.cti-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 8px; }
.cti-card {
  padding: 9px 11px; border-radius: 8px; border: 1px solid var(--os-border-soft);
  background: var(--gn-card); display: flex; flex-direction: column; gap: 6px;
}
.cti-card__top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.cti-kind {
  padding: 1px 7px; border-radius: 999px; font-size: 10.5px; font-weight: 600; white-space: nowrap;
}
.cti-kind.is-debunk { background: var(--dsw-static-red-50); color: var(--os-danger); }
.cti-kind.is-append_reversal { background: #ffefe6; color: #d9480f; }
.cti-kind.is-answered_qa { background: var(--dsw-static-green-100); color: var(--os-success); }
.cti-kind.is-echo_pain { background: var(--dsw-static-amber-100); color: var(--os-warn); }

.cti-stance {
  padding: 1px 6px; border-radius: 4px; font-size: 10.5px;
  background: var(--os-bg-subtle); color: var(--os-text-3); white-space: nowrap;
}
.cti-stance.is-praise { background: var(--dsw-static-green-100); color: var(--os-success); }
.cti-stance.is-complaint { background: var(--dsw-static-red-50); color: var(--os-danger); }
.cti-stance.is-question { background: var(--dsw-static-amber-100); color: var(--os-warn); }
.cti-stance.is-mini { font-size: 10px; padding: 0 5px; }

.cti-root {
  margin: 0; font-size: 12px; color: var(--os-text); line-height: 1.48;
  word-break: break-word; white-space: pre-wrap;
}
.cti-replies {
  display: flex; flex-direction: column; gap: 4px; padding-left: 8px;
  border-left: 2px solid var(--os-border-soft);
}
.cti-reply { display: flex; align-items: baseline; gap: 5px; font-size: 11.5px; line-height: 1.45; }
.cti-arrow { color: var(--os-primary); font-weight: 700; flex: none; }
.cti-reply__text { color: var(--os-text-2); flex: 1; min-width: 0; word-break: break-word; }
.cti-takeaway {
  margin: 0; padding: 5px 8px; border-radius: 6px; background: var(--os-bg-subtle);
  font-size: 11.5px; color: var(--os-text-2); line-height: 1.45;
}
</style>
