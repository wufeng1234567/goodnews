<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { PlatformAutoAuthInput, XAuthStatusView } from '@/api/global-hot'
import type { PlatformAccountRole } from '@/api/platform-accounts'
import type { PlatformLoginView } from '@/api/resources'
import {
  ACCOUNT_PLATFORMS,
  isAccountPoolPlatform,
  useUnifiedAccounts,
  type AccountPoolPlatform
} from '@/composables/useUnifiedAccounts'
import UnifiedAuthPopoverPane from './UnifiedAuthPopoverPane.vue'

const PLATFORM_STORAGE_KEY = 'goodnews:auth-popover:platform:v1'

function loadSavedPlatform(): AccountPoolPlatform {
  try {
    const val = localStorage.getItem(PLATFORM_STORAGE_KEY)
    if (isAccountPoolPlatform(val)) return val
  } catch {
    // 忽略存储不可用
  }
  return 'jd'
}

const props = withDefaults(
  defineProps<{
    xAuth?: XAuthStatusView
    xLogin?: PlatformLoginView | null
    loginBusy?: boolean
    busy?: boolean
    error?: string | null
    notice?: string | null
    align?: 'left' | 'right'
  }>(),
  {
    xAuth: undefined,
    xLogin: null,
    loginBusy: false,
    busy: false,
    error: null,
    notice: null,
    align: 'right'
  }
)

const emit = defineEmits<{
  (event: 'start-login'): void
  (event: 'save-cookie', cookie: string): void
  (event: 'save-auto-auth', input: PlatformAutoAuthInput): void
  (event: 'clear-auto-auth'): void
  (event: 'logout'): void
  (event: 'refresh-auth'): void
}>()

const router = useRouter()
const open = ref(false)
const selectedPlatform = ref<AccountPoolPlatform>(loadSavedPlatform())
const rootRef = ref<HTMLElement | null>(null)

const {
  accounts,
  byPlatform,
  summary,
  busyAccountId,
  verifyingId,
  verifyingAll,
  error: unifiedError,
  notice: unifiedNotice,
  getActiveLogin,
  load,
  addAccount,
  updateMeta,
  startLogin,
  resumeLogin,
  cancelLogin,
  saveCookie,
  saveAutoAuth,
  clearAutoAuth,
  verify,
  verifyAll,
  resetHealth
} = useUnifiedAccounts({
  onXMutated: () => emit('refresh-auth')
})

watch(selectedPlatform, (val) => {
  try {
    localStorage.setItem(PLATFORM_STORAGE_KEY, val)
  } catch {
    // 忽略
  }
})

watch(
  () => [props.xAuth?.updatedAt, props.xLogin?.status] as const,
  ([updatedAt, loginStatus], [prevUpdated, prevStatus]) => {
    if (updatedAt !== prevUpdated || (loginStatus !== prevStatus && loginStatus === 'success')) {
      void load()
    }
  }
)

const selectedAccounts = computed(() =>
  accounts.value.filter((a) => a.platform === selectedPlatform.value)
)

const effectiveReadyCount = computed(() => {
  const xFallback = props.xAuth?.loggedIn ? (props.xAuth.readyCount ?? 1) : 0
  return summary.value.total > 0 ? summary.value.ready : xFallback
})

const triggerText = computed(() =>
  effectiveReadyCount.value > 0 ? `账号池 · ${effectiveReadyCount.value} 可用` : '平台账号'
)

function optionCountLabel(id: AccountPoolPlatform): string {
  const bucket = byPlatform.value[id]
  return `${bucket.ready}/${bucket.total}`
}

const triggerTitle = computed(() => {
  const lines = ACCOUNT_PLATFORMS.map((opt) => `${opt.label}：${optionCountLabel(opt.id)} 可用`)
  return `点击切换平台账号登录与测试\n${lines.join('\n')}`
})

const subHint = computed(() =>
  selectedPlatform.value === 'x'
    ? '独立配置目录持久化保存，登录态与其余平台统一管理'
    : '独立浏览器目录持久化保存登录态与身份信息'
)

const displayError = computed(() =>
  unifiedError.value ?? (selectedPlatform.value === 'x' ? props.error : null)
)
const displayNotice = computed(() =>
  unifiedNotice.value ?? (selectedPlatform.value === 'x' ? props.notice : null)
)

async function onQuickLogin(platform: AccountPoolPlatform) {
  const list = selectedAccounts.value
  const existing = list.find((a) => a.isDefault) ?? list[0]
  if (existing) {
    await startLogin(platform, existing.id)
    return
  }
  const created = await addAccount({
    platform,
    label: '默认账号',
    role: 'main',
    isDefault: true
  })
  if (created) await startLogin(created.platform, created.id)
}

async function onCreateAndLogin(
  platform: AccountPoolPlatform,
  payload: { label?: string; role: PlatformAccountRole; email?: string }
) {
  const created = await addAccount({ platform, ...payload })
  if (created) await startLogin(created.platform, created.id)
}

function toggleOpen() {
  open.value = !open.value
  if (open.value) {
    void load()
  }
}

function openSettings() {
  open.value = false
  void router.push(`/settings/accounts/${selectedPlatform.value}`)
}

function onDocPointerDown(event: MouseEvent) {
  if (!open.value || !rootRef.value) return
  if (!rootRef.value.contains(event.target as Node)) {
    open.value = false
  }
}

function onDocKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) open.value = false
}

onMounted(() => {
  void load()
  window.addEventListener('pointerdown', onDocPointerDown)
  window.addEventListener('keydown', onDocKeyDown)
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onDocPointerDown)
  window.removeEventListener('keydown', onDocKeyDown)
})
</script>

<template>
  <div ref="rootRef" class="gh-pop">
    <button
      type="button"
      class="gh-auth-trigger"
      :class="{ 'is-ready': effectiveReadyCount > 0, 'is-open': open }"
      :title="triggerTitle"
      @click="toggleOpen"
    >
      <span class="gh-auth-dot" :class="{ 'is-on': effectiveReadyCount > 0 }" aria-hidden="true" />
      <span>{{ triggerText }}</span>
    </button>

    <div
      v-if="open"
      class="gh-pop__panel"
      :class="{ 'is-right': align !== 'left' }"
      role="dialog"
      aria-label="平台账号登录与管理"
    >
      <div class="gh-pop__head">
        <div class="gh-pop__plat-bar">
          <select v-model="selectedPlatform" class="gh-pop__plat-select" aria-label="选择登录平台">
            <option v-for="opt in ACCOUNT_PLATFORMS" :key="opt.id" :value="opt.id">
              {{ opt.label }} ({{ optionCountLabel(opt.id) }})
            </option>
          </select>
          <p class="gh-pop__sub">{{ subHint }}</p>
        </div>
        <div class="gh-pop__head-links">
          <button
            v-if="selectedAccounts.some((a) => a.hasCookie)"
            type="button"
            class="gh-pop__link"
            :disabled="verifyingAll"
            @click="verifyAll(selectedPlatform)"
          >
            {{ verifyingAll ? '校验中…' : '校验' }}
          </button>
          <button type="button" class="gh-pop__link" @click="openSettings">
            管理账号 ↗
          </button>
        </div>
      </div>

      <UnifiedAuthPopoverPane
        :platform="selectedPlatform"
        :accounts="selectedAccounts"
        :get-active-login="getActiveLogin"
        :busy-account-id="busyAccountId"
        :verifying-id="verifyingId"
        :verifying-all="verifyingAll"
        :error="displayError"
        :notice="displayNotice"
        @login="(id) => startLogin(selectedPlatform, id)"
        @resume-login="(id) => resumeLogin(selectedPlatform, id)"
        @cancel-login="(id) => cancelLogin(selectedPlatform, id)"
        @verify="(id) => verify(selectedPlatform, id)"
        @set-default="(id) => updateMeta(selectedPlatform, id, { isDefault: true })"
        @reset-health="(id) => resetHealth(selectedPlatform, id)"
        @quick-login="onQuickLogin(selectedPlatform)"
        @create-and-login="(p) => onCreateAndLogin(selectedPlatform, p)"
        @create-only="(p) => addAccount({ platform: selectedPlatform, ...p })"
        @save-cookie="(p) => saveCookie(selectedPlatform, p.accountId, p)"
        @save-auto-auth="(p) => saveAutoAuth(p.accountId, p.input)"
        @clear-auto-auth="(id) => clearAutoAuth(id)"
      />
    </div>
  </div>
</template>

<style scoped>
.gh-pop { position: relative; }
.gh-auth-trigger {
  display: inline-flex; align-items: center; gap: 6px;
  height: 30px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; cursor: pointer;
  white-space: nowrap;
}
.gh-auth-trigger.is-ready { border-color: var(--os-border); color: var(--os-text); }
.gh-auth-trigger.is-open { border-color: var(--os-primary); }
.gh-auth-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--os-text-4); }
.gh-auth-dot.is-on { background: var(--os-success); }
.gh-pop__panel {
  position: absolute; top: calc(100% + 6px); left: 0; z-index: 40;
  width: min(420px, 92vw); padding: 14px; border: 1px solid var(--os-border); border-radius: 12px;
  background: var(--gn-card); box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
}
.gh-pop__panel.is-right { left: auto; right: 0; }
.gh-pop__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.gh-pop__plat-bar { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
.gh-pop__plat-select {
  height: 29px; padding: 0 8px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--os-bg); color: var(--os-text); font-size: 13px; font-weight: 600; cursor: pointer;
}
.gh-pop__head-links { display: flex; align-items: center; gap: 6px; flex: none; }
.gh-pop__sub { margin: 2px 0 0; font-size: 11.5px; color: var(--os-text-3); }
.gh-pop__link {
  border: 1px solid var(--os-border); border-radius: 7px; background: var(--os-bg);
  color: var(--os-primary); font-size: 11.5px; padding: 3px 8px; cursor: pointer; white-space: nowrap;
}
.gh-pop__link:disabled { opacity: 0.55; cursor: not-allowed; }
</style>
