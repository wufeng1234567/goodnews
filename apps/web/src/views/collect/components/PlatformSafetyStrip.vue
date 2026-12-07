<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { EcommerceCollectMode, PlatformCapabilityItem, ReviewFilter, XhsCollectMode } from '@/api/social-collect'
import { SOCIAL_PLATFORM_LABELS, type SocialLinkPlatform } from '../composables/detect-social-link'

const props = defineProps<{
  capabilities: Record<SocialLinkPlatform, PlatformCapabilityItem>
  detectedPlatform: SocialLinkPlatform | null
  isCreatorMode: boolean
  showFinder: boolean
  xhsMode: XhsCollectMode
  ecomMode: EcommerceCollectMode
  reviewFilter: ReviewFilter
  loading?: boolean
}>()

const emit = defineEmits<{
  (event: 'toggle-finder'): void
  (event: 'update:xhsMode', value: XhsCollectMode): void
  (event: 'update:ecomMode', value: EcommerceCollectMode): void
  (event: 'update:reviewFilter', value: ReviewFilter): void
  (event: 'go-review-import'): void
}>()

const PLATFORM_META: Array<{ id: SocialLinkPlatform; name: string; idleText: string; idleTone: 'green' | 'amber' }> = [
  { id: 'bilibili', name: 'B站', idleText: '免登录 · 视频/UP主', idleTone: 'green' },
  { id: 'douyin', name: '抖音', idleText: '免登录访客 · 分享链', idleTone: 'green' },
  { id: 'xiaohongshu', name: '小红书', idleText: '免登录正文 · 高风控', idleTone: 'amber' },
  { id: 'taobao', name: '淘宝天猫', idleText: '安全探测 · 高风控', idleTone: 'amber' },
  { id: 'jd', name: '京东', idleText: '安全探测 · 高风控', idleTone: 'amber' }
]

const REVIEW_FILTER_OPTIONS: Array<{ value: ReviewFilter; label: string }> = [
  { value: 'all_hot', label: '全部热评' },
  { value: 'negative', label: '差评痛点' },
  { value: 'append', label: '追评长测' },
  { value: 'with_media', label: '带图实拍' }
]

const nowMs = ref(Date.now())
let cooldownTimer: ReturnType<typeof setInterval> | null = null

const hasActiveCooldown = computed(() =>
  PLATFORM_META.some((m) => {
    const iso = props.capabilities[m.id]?.cooldownUntil
    return iso ? Date.parse(iso) > nowMs.value : false
  })
)

function stopCooldownTimer() {
  if (!cooldownTimer) return
  clearInterval(cooldownTimer)
  cooldownTimer = null
}

watch(hasActiveCooldown, (active) => {
  if (!active) return stopCooldownTimer()
  if (cooldownTimer) return
  nowMs.value = Date.now()
  cooldownTimer = setInterval(() => { nowMs.value = Date.now() }, 1000)
}, { immediate: true })

onBeforeUnmount(stopCooldownTimer)

function formatCooldownLeft(iso: string | null | undefined): string | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (Number.isNaN(ms) || ms <= nowMs.value) return null
  const remSec = Math.max(1, Math.ceil((ms - nowMs.value) / 1000))
  const pad = (n: number) => String(n).padStart(2, '0')
  if (remSec >= 3600) return `${Math.floor(remSec / 3600)}h${pad(Math.floor((remSec % 3600) / 60))}m`
  return `${pad(Math.floor(remSec / 60))}:${pad(remSec % 60)}`
}

const statusBadges = computed(() =>
  PLATFORM_META.map((meta) => {
    const cap = props.capabilities[meta.id]
    const left = formatCooldownLeft(cap?.cooldownUntil)
    const notes = [cap?.safeDefault, ...(cap?.antiBanNotes ?? [])].filter(Boolean)
    if (left && cap?.cooldownUntil) {
      const dt = new Date(cap.cooldownUntil)
      const pad = (n: number) => String(n).padStart(2, '0')
      notes.unshift(`当前处于风控冷却至 ${pad(dt.getHours())}:${pad(dt.getMinutes())}`)
    }
    return {
      id: meta.id,
      name: meta.name,
      text: left ? `冷却 ${left}` : meta.idleText,
      tone: left ? (meta.idleTone === 'amber' ? 'red' : 'amber') : meta.idleTone,
      title: notes.join(' ｜ ')
    }
  })
)

const isXhsMode = computed(() => !props.isCreatorMode && props.detectedPlatform === 'xiaohongshu')
const isEcomMode = computed(() => !props.isCreatorMode && (props.detectedPlatform === 'taobao' || props.detectedPlatform === 'jd'))
</script>

<template>
  <div class="pss">
    <div class="pss-status" aria-label="五大平台防风控安全状态">
      <span v-for="badge in statusBadges" :key="badge.id" class="pss-badge" :class="`is-${badge.tone}`" :title="badge.title">
        <span class="pss-badge__dot" aria-hidden="true" />
        <strong>{{ badge.name }}</strong>
        <span>{{ badge.text }}</span>
      </span>
      <button type="button" class="pss-finder-btn" :class="{ 'is-active': showFinder }" title="按关键词检索 B 站候选视频并查看讨论热度与推荐采集预算" @click="emit('toggle-finder')">
        先搜视频
      </button>
    </div>

    <slot />

    <div v-if="isXhsMode" class="pss-mode">
      <div class="pss-tip">
        <span>免登录仅提正文与图文，0 封号风险</span>
        <button type="button" class="pss-link" @click="emit('go-review-import')">改用零风控文本导入</button>
      </div>
      <label class="pss-check" title="需在设置页绑定非主力小号，单次硬封顶 60 条，遇风控立即熔断">
        <input type="checkbox" :checked="xhsMode === 'guarded_comments'" :disabled="loading" @change="emit('update:xhsMode', ($event.target as HTMLInputElement).checked ? 'guarded_comments' : 'safe_note_only')" />
        <span>受限模式抓评论（≤60条，禁用主号）</span>
      </label>
    </div>

    <div v-else-if="isEcomMode" class="pss-mode pss-ecom">
      <div class="pss-ecom__row">
        <span class="pss-ecom__label">评价筛选</span>
        <div class="pss-seg" role="radiogroup" aria-label="电商评价筛选">
          <button v-for="opt in REVIEW_FILTER_OPTIONS" :key="opt.value" type="button" class="pss-seg__btn" :class="{ 'is-active': reviewFilter === opt.value }" :disabled="loading" @click="emit('update:reviewFilter', opt.value)">
            {{ opt.label }}
          </button>
        </div>
        <button type="button" class="pss-link pss-link--right" @click="emit('go-review-import')">改用零风控文本导入</button>
      </div>
      <label class="pss-check" title="默认安全探测或改用文本/JSON导入，仅需在设置绑定非主力小号后低频使用">
        <input type="checkbox" :checked="ecomMode === 'guarded_comments'" :disabled="loading" @change="emit('update:ecomMode', ($event.target as HTMLInputElement).checked ? 'guarded_comments' : 'safe_probe')" />
        <span>启用小号低频取评（高风控）</span>
      </label>
    </div>

    <div v-else-if="detectedPlatform && !isCreatorMode" class="pss-hint">
      已识别 {{ SOCIAL_PLATFORM_LABELS[detectedPlatform] }} 目标链接
    </div>
  </div>
</template>

<style scoped>
.pss { display: flex; flex-direction: column; gap: 10px; }
.pss-status { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.pss-finder-btn {
  margin-left: auto; height: 26px; padding: 0 10px; border: 1px solid var(--os-border);
  border-radius: 999px; background: var(--gn-card); color: var(--os-text-2);
  font-size: 11.5px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.pss-finder-btn:hover,
.pss-finder-btn.is-active { border-color: var(--os-primary); background: var(--gn-accent-soft); color: var(--os-primary); }
.pss-badge {
  display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px;
  border-radius: 999px; font-size: 11.5px; white-space: nowrap; cursor: help; font-variant-numeric: tabular-nums;
}
.pss-badge__dot { width: 6px; height: 6px; border-radius: 50%; flex: none; }
.pss-badge.is-green { background: var(--dsw-static-green-100); color: var(--os-success); }
.pss-badge.is-green .pss-badge__dot { background: var(--os-success); }
.pss-badge.is-amber { background: var(--dsw-static-amber-100); color: var(--os-warn); }
.pss-badge.is-amber .pss-badge__dot { background: var(--os-warn); }
.pss-badge.is-red { background: var(--dsw-static-red-50); color: var(--os-danger); }
.pss-badge.is-red .pss-badge__dot { background: var(--os-danger); }
.pss-mode { display: flex; flex-direction: column; gap: 6px; }
.pss-tip {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding: 6px 10px; border-radius: 8px; background: var(--dsw-static-amber-100); color: var(--os-warn); font-size: 12px;
}
.pss-ecom { padding: 8px 10px; border-radius: 8px; background: var(--os-bg-subtle); }
.pss-ecom__row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pss-ecom__label { font-size: 12px; color: var(--os-text-2); font-weight: 500; white-space: nowrap; }
.pss-seg { display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 2px; border-radius: 7px; background: var(--gn-card); }
.pss-seg__btn {
  height: 24px; padding: 0 9px; border: none; border-radius: 5px; background: transparent;
  color: var(--os-text-3); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.pss-seg__btn:hover:not(:disabled) { color: var(--os-text); }
.pss-seg__btn.is-active { background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.pss-check { display: inline-flex; align-items: center; gap: 6px; padding-left: 2px; font-size: 12px; color: var(--os-text-3); cursor: pointer; }
.pss-link {
  border: none; background: transparent; padding: 0; color: var(--os-primary);
  font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.pss-link:hover { text-decoration: underline; }
.pss-link--right { margin-left: auto; }
.pss-hint { font-size: 11.5px; color: var(--os-text-3); }
</style>
