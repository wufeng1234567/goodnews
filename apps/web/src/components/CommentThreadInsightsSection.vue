<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type {
  CommentHotVoiceSummary,
  CommentInsightScene,
  CommentThreadDebateItem
} from '@/api/resources'

const props = defineProps<{
  hotVoice?: CommentHotVoiceSummary
  threadDebates?: CommentThreadDebateItem[]
  scene?: CommentInsightScene
}>()

const isDiscussion = computed(() => props.scene === 'discussion')

const stanceLabelMap = computed<Record<CommentThreadDebateItem['rootStance'], string>>(() =>
  isDiscussion.value
    ? { praise: '正向', complaint: '质疑', question: '提问', neutral: '中立' }
    : { praise: '夸赞', complaint: '吐槽', question: '提问', neutral: '中立' }
)

const expandedMap = ref<Record<string, boolean>>({})
const debates = computed(() => props.threadDebates ?? [])
const hasContent = computed(() => Boolean(props.hotVoice) || debates.value.length > 0)

const isNeutralDiscussion = computed(() => {
  const hv = props.hotVoice
  if (!hv || !isDiscussion.value) return false
  return hv.likeWeightedPraisePct + hv.likeWeightedComplaintPct < 5
})

watch(
  () => props.threadDebates,
  () => {
    expandedMap.value = {}
  }
)

function pctWidth(pct: number): string {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)))
  return `${clamped}%`
}

function isExpanded(rootId: string): boolean {
  return Boolean(expandedMap.value[rootId])
}

function toggleExpand(rootId: string): void {
  expandedMap.value = {
    ...expandedMap.value,
    [rootId]: !expandedMap.value[rootId]
  }
}

function isLongText(text: string, limit: number): boolean {
  const trimmed = text.trim()
  if (trimmed.length > limit) return true
  const lineBreaks = trimmed.match(/\n/g)?.length ?? 0
  return lineBreaks >= 3
}

function hasOverflowContent(item: CommentThreadDebateItem): boolean {
  if (isLongText(item.rootText, 110)) return true
  return item.topReplies.slice(0, 2).some((rep) => isLongText(rep.text, 80))
}

function formatCardText(text: string, expanded: boolean): string {
  if (expanded) return text
  return text.replace(/\n{2,}/g, '\n').trim()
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
        <span class="is-complaint" :style="{ width: pctWidth(hotVoice.likeWeightedComplaintPct) }" />
      </div>

      <div class="cti-voice__nums">
        <span class="cti-num is-praise">
          {{ isDiscussion ? '点赞加权正向' : '点赞加权好评' }}
          <strong>{{ hotVoice.likeWeightedPraisePct }}%</strong>
        </span>
        <span class="cti-num is-complaint">
          {{ isDiscussion ? '点赞加权质疑' : '点赞加权吐槽' }}
          <strong>{{ hotVoice.likeWeightedComplaintPct }}%</strong>
        </span>
        <span class="cti-num is-raw">
          原始条数：{{ isDiscussion ? '正向' : '好评' }} {{ hotVoice.countPraisePct }}% /
          {{ isDiscussion ? '质疑' : '吐槽' }} {{ hotVoice.countComplaintPct }}%
        </span>
      </div>

      <p v-if="isNeutralDiscussion" class="cti-neutral-hint">
        当前讨论以事实阐述、观点探讨或提问互动为主，消费类褒贬词较少，建议重点查看下方高赞交锋与楼中楼。
      </p>

      <div v-if="hotVoice.sentimentInverted" class="cti-alert" role="alert">
        ⚠️ 声量倒挂预警：{{
          hotVoice.inversionNote || '表面评论条数与高赞声量存在明显倒挂，请重点核查高赞讨论与楼中楼反转'
        }}
      </div>
    </section>

    <section v-if="debates.length > 0" class="cti-debates" aria-label="父评与楼中楼交锋">
      <header class="cti-debates__head">
        <strong class="cti-title">父评 × 楼中楼交锋</strong>
        <span class="cti-count">{{ debates.length }}</span>
      </header>

      <div
        class="cti-cards"
        :class="{ 'is-single': debates.length === 1, 'is-pair': debates.length === 2 }"
      >
        <article v-for="item in debates" :key="item.rootId" class="cti-card">
          <div class="cti-card__top">
            <span class="cti-kind" :class="`is-${item.kind}`">{{ item.kindLabel }}</span>
            <span class="cti-stance" :class="`is-${item.rootStance}`">
              父评·{{ stanceLabelMap[item.rootStance] }}
            </span>
            <span class="cti-meta cti-meta--right">
              {{ item.rootLikeCount }} 赞 · {{ item.rootReplyCount }} 回复
            </span>
          </div>

          <div v-if="item.rootAuthor || item.rootIpLocation" class="cti-author-row">
            <span v-if="item.rootAuthor">{{ item.rootAuthor }}</span>
            <span v-if="item.rootIpLocation" class="cti-ip">{{ item.rootIpLocation }}</span>
          </div>

          <p class="cti-root" :class="{ 'is-clamped': !isExpanded(item.rootId) }">
            {{ formatCardText(item.rootText, isExpanded(item.rootId)) }}
          </p>

          <div v-if="item.topReplies.length > 0" class="cti-replies">
            <div v-for="rep in item.topReplies.slice(0, 2)" :key="rep.id" class="cti-reply">
              <span class="cti-arrow" aria-hidden="true">↳</span>
              <span class="cti-stance is-mini" :class="`is-${rep.stance}`">
                {{ stanceLabelMap[rep.stance] }}
              </span>
              <div class="cti-reply__body">
                <span v-if="rep.author || rep.ipLocation" class="cti-reply__who">
                  {{ rep.author || '' }}<template v-if="rep.ipLocation"> · {{ rep.ipLocation }}</template>
                </span>
                <span
                  class="cti-reply__text"
                  :class="{ 'is-clamped': !isExpanded(item.rootId) }"
                >
                  {{ formatCardText(rep.text, isExpanded(item.rootId)) }}
                </span>
              </div>
              <span class="cti-meta">{{ rep.likeCount }} 赞</span>
            </div>
          </div>

          <div v-if="hasOverflowContent(item)" class="cti-card__toggle-row">
            <button
              type="button"
              class="cti-expand-btn"
              :aria-expanded="isExpanded(item.rootId)"
              :title="isExpanded(item.rootId) ? '收起长评原文，恢复紧凑卡片视图' : '展开查看完整父评与楼中楼长文'"
              @click="toggleExpand(item.rootId)"
            >
              {{ isExpanded(item.rootId) ? '收起' : '展开全文' }}
            </button>
          </div>

          <p v-if="item.takeaway" class="cti-takeaway">结论：{{ item.takeaway }}</p>
        </article>
      </div>
    </section>
  </div>
</template>

<style scoped>
.cti { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.cti-voice {
  padding: 9px 11px; border-radius: 8px; border: 1px solid var(--os-border-soft);
  background: var(--gn-card); display: flex; flex-direction: column; gap: 6px;
}
.cti-voice__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.cti-title { font-size: 12px; font-weight: 600; color: var(--os-text-2); }
.cti-meta { font-size: 11px; color: var(--os-text-3); font-variant-numeric: tabular-nums; white-space: nowrap; }
.cti-meta--right { margin-left: auto; }
.cti-bar { display: flex; height: 7px; border-radius: 999px; overflow: hidden; background: var(--os-bg-subtle); }
.cti-bar span { display: block; height: 100%; }
.cti-bar .is-praise { background: var(--os-success); }
.cti-bar .is-complaint { background: var(--os-danger); }
.cti-voice__nums { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; font-size: 11.5px; }
.cti-num.is-praise { color: var(--os-success); }
.cti-num.is-complaint { color: var(--os-danger); }
.cti-num.is-raw { color: var(--os-text-3); margin-left: auto; font-size: 11px; }
.cti-neutral-hint { margin: 0; font-size: 11.5px; color: var(--os-text-3); line-height: 1.45; }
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
.cti-cards { columns: 280px 3; column-gap: 8px; margin-bottom: -8px; }
.cti-cards.is-single { columns: 1; }
.cti-cards.is-pair { columns: 280px 2; }
.cti-card {
  display: inline-flex; flex-direction: column; gap: 6px; width: 100%; box-sizing: border-box;
  vertical-align: top; break-inside: avoid; -webkit-column-break-inside: avoid;
  margin-bottom: 8px; padding: 9px 11px; border-radius: 8px;
  border: 1px solid var(--os-border-soft); background: var(--gn-card);
}
.cti-card__top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.cti-kind { padding: 1px 7px; border-radius: 999px; font-size: 10.5px; font-weight: 600; white-space: nowrap; }
.cti-kind.is-debunk { background: var(--dsw-static-red-50); color: var(--os-danger); }
.cti-kind.is-append_reversal { background: #ffefe6; color: #d9480f; }
.cti-kind.is-answered_qa { background: var(--dsw-static-green-100); color: var(--os-success); }
.cti-kind.is-echo_pain { background: var(--dsw-static-amber-100); color: var(--os-warn); }
.cti-kind.is-hot_discussion { background: var(--gn-accent-soft); color: var(--os-primary); }
.cti-stance {
  padding: 1px 6px; border-radius: 4px; font-size: 10.5px;
  background: var(--os-bg-subtle); color: var(--os-text-3); white-space: nowrap; flex: none;
}
.cti-stance.is-praise { background: var(--dsw-static-green-100); color: var(--os-success); }
.cti-stance.is-complaint { background: var(--dsw-static-red-50); color: var(--os-danger); }
.cti-stance.is-question { background: var(--dsw-static-amber-100); color: var(--os-warn); }
.cti-stance.is-mini { font-size: 10px; padding: 0 5px; margin-top: 2px; }
.cti-author-row { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--os-text-3); }
.cti-ip { padding: 0 5px; border-radius: 4px; background: var(--os-bg-subtle); }
.cti-root { margin: 0; font-size: 12px; color: var(--os-text); line-height: 1.48; word-break: break-word; white-space: pre-wrap; }
.cti-root.is-clamped { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; line-clamp: 4; overflow: hidden; }
.cti-replies { display: flex; flex-direction: column; gap: 5px; padding-left: 8px; border-left: 2px solid var(--os-border-soft); }
.cti-reply { display: flex; align-items: flex-start; gap: 5px; font-size: 11.5px; line-height: 1.45; }
.cti-arrow { color: var(--os-primary); font-weight: 700; flex: none; }
.cti-reply__body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.cti-reply__who { font-size: 10.5px; color: var(--os-text-3); }
.cti-reply__text { color: var(--os-text-2); word-break: break-word; white-space: pre-wrap; }
.cti-reply__text.is-clamped { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; }
.cti-card__toggle-row { display: flex; justify-content: flex-end; }
.cti-expand-btn {
  padding: 1px 6px; border: none; border-radius: 4px; background: transparent;
  color: var(--os-primary); font-size: 11px; font-weight: 500; cursor: pointer; line-height: 1.4;
}
.cti-expand-btn:hover { background: var(--gn-accent-soft); }
.cti-takeaway {
  margin: 0; padding: 5px 8px; border-radius: 6px; background: var(--os-bg-subtle);
  font-size: 11.5px; color: var(--os-text-2); line-height: 1.45;
}
</style>
