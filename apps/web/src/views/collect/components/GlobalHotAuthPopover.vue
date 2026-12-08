<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { usePlatformAccounts } from '@/composables/usePlatformAccounts'
import type { PlatformAccountRole, SocialAccountPlatform } from '@/api/platform-accounts'
import {
  resetXAccountHealth,
  startXAccountLogin,
  verifyAllXAccounts,
  verifyXAccount,
  type XAccountView
} from '@/api/x-accounts'
import XAutoAuthForm from '@/views/settings/components/XAutoAuthForm.vue'
import SocialAuthPopoverPane from './SocialAuthPopoverPane.vue'
import type { PlatformAutoAuthInput, XAuthStatusView } from '@/api/global-hot'
import type { PlatformLoginView } from '@/api/resources'

type PopoverPlatform = SocialAccountPlatform | 'x'
const PLATFORM_STORAGE_KEY = 'goodnews:auth-popover:platform:v1'
const PLATFORM_OPTIONS: Array<{ id: PopoverPlatform; label: string }> = [
  { id: 'jd', label: '京东' },
  { id: 'taobao', label: '淘宝 / 天猫' },
  { id: 'xiaohongshu', label: '小红书' },
  { id: 'douyin', label: '抖音' },
  { id: 'bilibili', label: 'B站' },
  { id: 'x', label: 'X (Twitter)' }
]

function loadSavedPlatform(): PopoverPlatform {
  try {
    const val = localStorage.getItem(PLATFORM_STORAGE_KEY)
    if (PLATFORM_OPTIONS.some((item) => item.id === val)) return val as PopoverPlatform
  } catch {
    // 忽略存储不可用
  }
  return 'jd'
}

const props = withDefaults(
  defineProps<{
    xAuth: XAuthStatusView
    xLogin: PlatformLoginView | null
    loginBusy: boolean
    busy: boolean
    error: string | null
    notice: string | null
    align?: 'left' | 'right'
  }>(),
  { align: 'right' }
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
const selectedPlatform = ref<PopoverPlatform>(loadSavedPlatform())
const rootRef = ref<HTMLElement | null>(null)
const draft = reactive({ authToken: '', ct0: '', cookie: '' })
const verifyingId = ref<string | null>(null)
const verifyingAll = ref(false)
const localError = ref<string | null>(null)
const localNotice = ref<string | null>(null)

const {
  accounts: poolAllAccounts,
  byPlatform: poolByPlatform,
  summary: poolSummary,
  busyAccountId: poolBusyId,
  verifyingId: poolVerifyingId,
  verifyingAll: poolVerifyingAll,
  error: poolError,
  notice: poolNotice,
  activeLogins: poolActiveLogins,
  load: loadPool,
  addAccount: addPoolAccount,
  updateMeta: updatePoolMeta,
  startLogin: startPoolLogin,
  cancelLogin: cancelPoolLogin,
  saveCookie: savePoolCookie,
  verify: verifyPoolAccount,
  verifyAll: verifyAllPoolAccounts,
  resetHealth: resetPoolHealth
} = usePlatformAccounts()

watch(selectedPlatform, (val) => {
  try {
    localStorage.setItem(PLATFORM_STORAGE_KEY, val)
  } catch {
    // 忽略
  }
})

const selectedPoolAccounts = computed(() =>
  selectedPlatform.value === 'x'
    ? []
    : poolAllAccounts.value.filter((a) => a.platform === selectedPlatform.value)
)

const accounts = computed<XAccountView[]>(() => props.xAuth.accounts ?? [])

const xReadyCount = computed(() => {
  if (accounts.value.length > 0) {
    return accounts.value.filter((a) => a.enabled && a.hasCookie && a.healthStatus === 'ready').length
  }
  return props.xAuth.loggedIn ? (props.xAuth.readyCount ?? 1) : 0
})

const combinedReadyCount = computed(() => xReadyCount.value + poolSummary.value.ready)

const triggerText = computed(() =>
  combinedReadyCount.value > 0 ? `账号池 · ${combinedReadyCount.value} 可用` : '平台账号'
)

function optionCountLabel(id: PopoverPlatform): string {
  if (id === 'x') return `${xReadyCount.value}/${accounts.value.length}`
  const bucket = poolByPlatform.value[id]
  return `${bucket.ready}/${bucket.total}`
}

const triggerTitle = computed(() => {
  const lines = PLATFORM_OPTIONS.map((opt) => `${opt.label}：${optionCountLabel(opt.id)} 可用`)
  return `点击切换平台账号登录与测试\n${lines.join('\n')}`
})

async function onQuickLoginSocial(platform: SocialAccountPlatform) {
  const existing = poolAllAccounts.value.find((a) => a.platform === platform)
  if (existing) {
    await startPoolLogin(existing.id)
    return
  }
  const created = await addPoolAccount({ platform, label: '默认账号', role: 'main', isDefault: true })
  if (created) await startPoolLogin(created.id)
}

async function onCreateAndLoginSocial(
  platform: SocialAccountPlatform,
  payload: { label?: string; role: PlatformAccountRole }
) {
  const created = await addPoolAccount({ platform, ...payload })
  if (created) await startPoolLogin(created.id)
}

function toggleOpen() {
  open.value = !open.value
  if (open.value) {
    void loadPool()
  }
}

function isActiveLogin(): boolean {
  return props.xLogin?.status === 'pending' || props.xLogin?.status === 'needs_human'
}

function onStartLogin() {
  open.value = false
  emit('start-login')
}

async function onVerifyAccount(id: string) {
  verifyingId.value = id
  localError.value = null
  localNotice.value = null
  try {
    const updated = await verifyXAccount(id)
    localNotice.value = updated.handle ? `已识别 @${updated.handle}` : '账号校验完成'
    emit('refresh-auth')
  } catch (err) {
    localError.value = err instanceof Error ? err.message : '校验失败'
  } finally {
    verifyingId.value = null
  }
}

async function onVerifyAll() {
  if (verifyingAll.value) return
  verifyingAll.value = true
  localError.value = null
  localNotice.value = null
  try {
    const overview = await verifyAllXAccounts()
    const restricted = overview.items.filter(
      (a) => a.hasCookie && a.healthStatus !== 'suspended' && a.searchStatus === 'restricted'
    ).length
    const extras: string[] = []
    if (overview.summary.suspended > 0) extras.push(`${overview.summary.suspended} 冻结`)
    if (restricted > 0) extras.push(`${restricted} 搜索受限`)
    localNotice.value =
      extras.length > 0
        ? `已校验 ${overview.summary.ready}/${overview.summary.total} 可用（${extras.join('、')}）`
        : `已校验 ${overview.summary.ready}/${overview.summary.total} 可用`
    emit('refresh-auth')
  } catch (err) {
    localError.value = err instanceof Error ? err.message : '全部校验失败'
  } finally {
    verifyingAll.value = false
  }
}

async function onResetAccountHealth(id: string) {
  localError.value = null
  try {
    await resetXAccountHealth(id)
    emit('refresh-auth')
  } catch (err) {
    localError.value = err instanceof Error ? err.message : '恢复失败'
  }
}

async function onAccountLogin(id: string) {
  localError.value = null
  try {
    await startXAccountLogin(id)
    localNotice.value = '已为该账号打开浏览器登录窗口，可在「系统设置」查看验证进度'
    emit('refresh-auth')
  } catch (err) {
    localError.value = err instanceof Error ? err.message : '启动登录失败'
  }
}

function submitCookie() {
  let cookie = draft.cookie.trim()
  if (!cookie && draft.authToken.trim() && draft.ct0.trim()) {
    cookie = `auth_token=${draft.authToken.trim()}; ct0=${draft.ct0.trim()}`
  }
  emit('save-cookie', cookie)
  if (cookie) {
    draft.authToken = ''
    draft.ct0 = ''
    draft.cookie = ''
  }
}

function openSettings() {
  open.value = false
  void router.push('/settings')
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
  void loadPool()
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
      :class="{ 'is-ready': combinedReadyCount > 0, 'is-open': open }"
      :title="triggerTitle"
      @click="toggleOpen"
    >
      <span class="gh-auth-dot" :class="{ 'is-on': combinedReadyCount > 0 }" aria-hidden="true" />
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
            <option v-for="opt in PLATFORM_OPTIONS" :key="opt.id" :value="opt.id">
              {{ opt.label }} ({{ optionCountLabel(opt.id) }})
            </option>
          </select>
          <p class="gh-pop__sub">
            {{
              selectedPlatform === 'x'
                ? xAuth.loggedIn
                  ? `${xAuth.readyCount ?? 1} 个可用 · 重点博主与全网搜默认免登录`
                  : '无号可用公开搜索 · 登录支持关注流'
                : '独立浏览器目录持久化保存登录态与身份信息'
            }}
          </p>
        </div>
        <div class="gh-pop__head-links">
          <button
            v-if="selectedPlatform === 'x' && (xAuth.loggedIn || accounts.some((a) => a.hasCookie))"
            type="button"
            class="gh-pop__link"
            :disabled="verifyingAll"
            @click="onVerifyAll"
          >
            {{ verifyingAll ? '校验中…' : '全部校验' }}
          </button>
          <button
            v-else-if="selectedPlatform !== 'x' && selectedPoolAccounts.some((a) => a.hasCookie)"
            type="button"
            class="gh-pop__link"
            :disabled="poolVerifyingAll"
            @click="verifyAllPoolAccounts(selectedPlatform)"
          >
            {{ poolVerifyingAll ? '校验中…' : '校验' }}
          </button>
          <button type="button" class="gh-pop__link" @click="openSettings">
            管理账号 ↗
          </button>
        </div>
      </div>

      <SocialAuthPopoverPane
        v-if="selectedPlatform !== 'x'"
        :platform="selectedPlatform"
        :accounts="selectedPoolAccounts"
        :active-logins="poolActiveLogins"
        :busy-account-id="poolBusyId"
        :verifying-id="poolVerifyingId"
        :verifying-all="poolVerifyingAll"
        :error="poolError"
        :notice="poolNotice"
        @login="(id) => startPoolLogin(id)"
        @cancel-login="(id) => cancelPoolLogin(id)"
        @verify="(id) => verifyPoolAccount(id)"
        @set-default="(id) => updatePoolMeta(id, { isDefault: true })"
        @reset-health="(id) => resetPoolHealth(id)"
        @quick-login="onQuickLoginSocial(selectedPlatform)"
        @create-and-login="(p) => onCreateAndLoginSocial(selectedPlatform as SocialAccountPlatform, p)"
        @create-only="(p) => addPoolAccount({ platform: selectedPlatform as SocialAccountPlatform, ...p })"
        @save-cookie="(p) => savePoolCookie(p.accountId, p.cookie, p.xsecToken)"
      />

      <template v-else>
        <ul v-if="accounts.length > 0" class="gh-acct-list">
          <li v-for="acc in accounts" :key="acc.id" class="gh-acct-row">
            <div class="gh-acct-info">
              <div class="gh-acct-line">
                <span class="gh-acct-role" :class="`is-${acc.role}`">
                  {{ acc.role === 'main' ? '主号' : '采集' }}
                </span>
                <strong v-if="acc.handle">@{{ acc.handle }}</strong>
                <span v-else>{{ acc.label }}</span>
                <span class="gh-acct-health" :class="`is-${acc.healthStatus}`">
                  {{
                    !acc.hasCookie
                      ? '未登录'
                      : acc.healthStatus === 'suspended'
                        ? '已冻结'
                        : acc.healthStatus === 'cooldown'
                          ? '冷却'
                          : acc.healthStatus === 'expired'
                            ? '失效'
                            : '正常'
                  }}
                </span>
                <span
                  v-if="acc.hasCookie && acc.healthStatus !== 'suspended' && acc.searchStatus === 'restricted'"
                  class="gh-acct-restrict"
                  title="搜索接口受限，公开检索优先调度其他采集号"
                >
                  搜索受限
                </span>
              </div>
              <div v-if="acc.email || acc.displayName" class="gh-acct-sub">
                <span v-if="acc.email">{{ acc.email }}</span>
                <span v-if="acc.displayName">{{ acc.displayName }}</span>
              </div>
            </div>
            <div class="gh-acct-btns">
              <button
                v-if="acc.hasCookie"
                type="button"
                class="gh-mini-btn"
                :disabled="verifyingId === acc.id || verifyingAll"
                @click="onVerifyAccount(acc.id)"
              >
                {{ verifyingId === acc.id ? '校验…' : '校验' }}
              </button>
              <button
                v-if="acc.healthStatus === 'cooldown' || acc.healthStatus === 'expired'"
                type="button"
                class="gh-mini-btn"
                @click="onResetAccountHealth(acc.id)"
              >
                恢复
              </button>
              <button
                v-if="!acc.hasCookie || acc.healthStatus === 'expired'"
                type="button"
                class="gh-mini-btn"
                @click="onAccountLogin(acc.id)"
              >
                登录
              </button>
            </div>
          </li>
        </ul>

        <div class="gh-pop__actions">
          <button
            type="button"
            class="gh-pop__btn gh-pop__btn--primary"
            :disabled="loginBusy || isActiveLogin()"
            @click="onStartLogin"
          >
            {{
              loginBusy || isActiveLogin()
                ? '登录进行中…'
                : xAuth.loggedIn
                  ? '重登默认号'
                  : '浏览器登录'
            }}
          </button>

          <button
            v-if="xAuth.loggedIn"
            type="button"
            class="gh-pop__btn"
            :disabled="busy || isActiveLogin()"
            @click="emit('logout')"
          >
            退出清除
          </button>
        </div>

        <p v-if="localError || error" class="gh-pop__err">{{ localError || error }}</p>
        <p v-if="localNotice || notice" class="gh-pop__ok">{{ localNotice || notice }}</p>

        <XAutoAuthForm
          :has-auto-auth="xAuth.hasAutoAuth"
          :auto-email-masked="xAuth.autoEmailMasked"
          :has-auto-pin="xAuth.hasAutoPin"
          :busy="busy"
          :disabled="isActiveLogin()"
          @save="emit('save-auto-auth', $event)"
          @clear="emit('clear-auto-auth')"
        />

        <details class="gh-pop__details">
          <summary>快速覆盖默认号 Cookie</summary>
          <div class="gh-pop__form">
            <div class="gh-pop__grid">
              <input
                v-model="draft.authToken"
                type="password"
                autocomplete="off"
                placeholder="auth_token"
              />
              <input v-model="draft.ct0" type="password" autocomplete="off" placeholder="ct0" />
            </div>
            <input
              v-model="draft.cookie"
              type="password"
              autocomplete="off"
              placeholder="或直接粘贴完整 Cookie 头"
            />
            <button
              type="button"
              class="gh-pop__btn"
              :disabled="busy"
              @click="submitCookie"
            >
              {{ busy ? '保存中…' : '保存 Cookie' }}
            </button>
          </div>
        </details>
      </template>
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
.gh-pop__head strong { font-size: 13.5px; color: var(--os-text); }
.gh-pop__sub { margin: 2px 0 0; font-size: 11.5px; color: var(--os-text-3); }
.gh-pop__link {
  border: 1px solid var(--os-border); border-radius: 7px; background: var(--os-bg);
  color: var(--os-primary); font-size: 11.5px; padding: 3px 8px; cursor: pointer; white-space: nowrap;
}
.gh-pop__link:disabled { opacity: 0.55; cursor: not-allowed; }
.gh-acct-list {
  list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px;
  max-height: 170px; overflow-y: auto;
}
.gh-acct-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 5px 8px; border-radius: 7px; background: var(--os-bg-subtle); font-size: 12px;
}
.gh-acct-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; overflow: hidden; }
.gh-acct-line { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; min-width: 0; }
.gh-acct-info strong { color: var(--os-text); white-space: nowrap; }
.gh-acct-sub {
  display: flex; flex-wrap: wrap; gap: 6px; font-size: 10.5px; color: var(--os-text-3);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.gh-acct-role {
  padding: 1px 5px; border-radius: 4px; font-size: 10.5px; background: var(--gn-card); color: var(--os-text-2);
}
.gh-acct-role.is-main { color: var(--os-primary); }
.gh-acct-role.is-worker { color: var(--os-success); }
.gh-acct-health { font-size: 11px; color: var(--os-text-3); }
.gh-acct-health.is-ready { color: var(--os-success); }
.gh-acct-health.is-cooldown { color: var(--os-warn); }
.gh-acct-health.is-expired { color: var(--os-danger); }
.gh-acct-health.is-suspended { color: var(--os-danger); font-weight: 600; }
.gh-acct-restrict {
  padding: 0 5px; border-radius: 4px; font-size: 10px;
  background: var(--dsw-static-amber-100); color: var(--os-warn);
}
.gh-acct-btns { display: flex; gap: 4px; flex: none; }
.gh-mini-btn {
  height: 22px; padding: 0 7px; border: 1px solid var(--os-border); border-radius: 5px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11px; cursor: pointer;
}
.gh-mini-btn:disabled { opacity: 0.55; }
.gh-pop__actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.gh-pop__btn {
  height: 30px; padding: 0 12px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.gh-pop__btn--primary { border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500; }
.gh-pop__btn:disabled { opacity: 0.55; cursor: not-allowed; }
.gh-pop__err { margin: 8px 0 0; font-size: 12px; color: var(--os-danger); }
.gh-pop__ok { margin: 8px 0 0; font-size: 12px; color: var(--os-success); }
.gh-pop__details { margin-top: 10px; }
.gh-pop__details summary { font-size: 12px; color: var(--os-text-3); cursor: pointer; user-select: none; }
.gh-pop__form { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
.gh-pop__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.gh-pop__form input {
  height: 30px; padding: 0 9px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--os-bg); color: var(--os-text); font-size: 12px; outline: none;
}
</style>
