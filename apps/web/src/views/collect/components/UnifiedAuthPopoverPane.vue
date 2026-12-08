<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { PlatformAutoAuthInput } from '@/api/global-hot'
import type { PlatformAccountRole } from '@/api/platform-accounts'
import type { PlatformLoginView } from '@/api/resources'
import {
  formatShortTime,
  formatUnifiedHealthLabel,
  type AccountPoolPlatform,
  type UnifiedAccountItem
} from '@/composables/useUnifiedAccounts'
import XAutoAuthForm from '@/views/settings/components/XAutoAuthForm.vue'

const props = defineProps<{
  platform: AccountPoolPlatform
  accounts: UnifiedAccountItem[]
  getActiveLogin: (platform: AccountPoolPlatform, id: string) => PlatformLoginView | null
  busyAccountId: string | null
  verifyingId: string | null
  verifyingAll: boolean
  error: string | null
  notice: string | null
}>()

const emit = defineEmits<{
  (event: 'login', id: string): void
  (event: 'resume-login', id: string): void
  (event: 'cancel-login', id: string): void
  (event: 'verify', id: string): void
  (event: 'set-default', id: string): void
  (event: 'reset-health', id: string): void
  (event: 'quick-login'): void
  (event: 'create-and-login', payload: { label?: string; role: PlatformAccountRole; email?: string }): void
  (event: 'create-only', payload: { label?: string; role: PlatformAccountRole; email?: string }): void
  (
    event: 'save-cookie',
    payload: { accountId: string; cookie: string; authToken?: string; ct0?: string; xsecToken?: string }
  ): void
  (event: 'save-auto-auth', payload: { accountId: string; input: PlatformAutoAuthInput }): void
  (event: 'clear-auto-auth', accountId: string): void
}>()

const showAdd = ref(false)
const addDraft = reactive<{ label: string; role: PlatformAccountRole; email: string }>({
  label: '',
  role: 'worker',
  email: ''
})
const cookieDraft = reactive<{
  accountId: string
  cookie: string
  authToken: string
  ct0: string
  xsecToken: string
}>({
  accountId: '',
  cookie: '',
  authToken: '',
  ct0: '',
  xsecToken: ''
})

watch(
  [() => props.platform, () => props.accounts],
  ([, list]) => {
    const def = list.find((a) => a.isDefault) ?? list[0]
    if (!list.some((a) => a.id === cookieDraft.accountId)) {
      cookieDraft.accountId = def?.id ?? ''
    }
  },
  { immediate: true }
)

const selectedTargetAccount = computed(
  () => props.accounts.find((a) => a.id === cookieDraft.accountId) ?? props.accounts[0] ?? null
)

const activeLoginEntry = computed(() => {
  for (const acc of props.accounts) {
    const view = props.getActiveLogin(props.platform, acc.id)
    if (view && (view.status === 'pending' || view.status === 'needs_human')) {
      return { account: acc, view }
    }
  }
  return null
})

const canSubmitCookie = computed(() => {
  if (props.busyAccountId !== null) return false
  if (cookieDraft.cookie.trim().length > 0) return true
  if (props.platform === 'x') {
    return cookieDraft.authToken.trim().length > 0 && cookieDraft.ct0.trim().length > 0
  }
  return false
})

function isLoginRunning(id: string): boolean {
  const s = props.getActiveLogin(props.platform, id)?.status
  return s === 'pending' || s === 'needs_human'
}

function submitAdd(loginNow: boolean) {
  const payload = {
    ...(addDraft.label.trim() ? { label: addDraft.label.trim() } : {}),
    role: addDraft.role,
    ...(props.platform === 'x' && addDraft.email.trim() ? { email: addDraft.email.trim() } : {})
  }
  addDraft.label = ''
  addDraft.email = ''
  showAdd.value = false
  if (loginNow) emit('create-and-login', payload)
  else emit('create-only', payload)
}

function submitCookie() {
  const targetId = selectedTargetAccount.value?.id
  if (!targetId || !canSubmitCookie.value) return
  emit('save-cookie', {
    accountId: targetId,
    cookie: cookieDraft.cookie.trim(),
    ...(cookieDraft.authToken.trim() ? { authToken: cookieDraft.authToken.trim() } : {}),
    ...(cookieDraft.ct0.trim() ? { ct0: cookieDraft.ct0.trim() } : {}),
    ...(cookieDraft.xsecToken.trim() ? { xsecToken: cookieDraft.xsecToken.trim() } : {})
  })
  cookieDraft.cookie = ''
  cookieDraft.authToken = ''
  cookieDraft.ct0 = ''
  cookieDraft.xsecToken = ''
}
</script>

<template>
  <div class="sap">
    <ul v-if="accounts.length > 0" class="sap-list">
      <li v-for="acc in accounts" :key="`${acc.platform}:${acc.id}`" class="sap-row">
        <div class="sap-info">
          <div class="sap-line">
            <span class="sap-role" :class="`is-${acc.role}`">
              {{ acc.role === 'main' ? '主号' : '采集' }}
            </span>
            <strong>{{ acc.primaryName || acc.label }}</strong>
            <span v-if="acc.uid" class="sap-uid">UID {{ acc.uid }}</span>
            <span v-if="acc.isDefault" class="sap-def">默认</span>
            <span class="sap-health" :class="`is-${acc.healthStatus}`">
              {{ formatUnifiedHealthLabel(acc, true) }}
            </span>
            <span
              v-if="acc.platform === 'x' && acc.hasCookie && acc.healthStatus !== 'suspended' && acc.searchStatus === 'restricted'"
              class="sap-restrict"
              title="搜索接口受限，公开检索优先调度其他采集号"
            >
              搜索受限
            </span>
          </div>
          <div class="sap-sub">
            <span v-if="acc.primaryName">{{ acc.label }}</span>
            <span v-if="acc.secondaryName">{{ acc.secondaryName }}</span>
            <span v-if="acc.email">{{ acc.email }}</span>
            <span v-for="tag in acc.metaTags" :key="tag">{{ tag }}</span>
            <span v-if="acc.lastLoginAt">登录 {{ formatShortTime(acc.lastLoginAt) }}</span>
            <span v-else-if="acc.lastCheckedAt">校验 {{ formatShortTime(acc.lastCheckedAt) }}</span>
          </div>
        </div>
        <div class="sap-btns">
          <button
            type="button"
            class="sap-mini sap-mini--pri"
            :disabled="busyAccountId === acc.id || isLoginRunning(acc.id)"
            @click="emit('login', acc.id)"
          >
            {{ isLoginRunning(acc.id) ? '登录中' : acc.hasCookie ? '重登' : '登录' }}
          </button>
          <button
            v-if="acc.hasCookie"
            type="button"
            class="sap-mini"
            :disabled="verifyingId === acc.id || verifyingAll || isLoginRunning(acc.id)"
            @click="emit('verify', acc.id)"
          >
            {{ verifyingId === acc.id ? '校验…' : '校验' }}
          </button>
          <button
            v-if="acc.healthStatus === 'cooldown' || acc.healthStatus === 'expired'"
            type="button"
            class="sap-mini"
            @click="emit('reset-health', acc.id)"
          >
            恢复
          </button>
          <button
            v-if="!acc.isDefault"
            type="button"
            class="sap-mini"
            @click="emit('set-default', acc.id)"
          >
            设默认
          </button>
        </div>
      </li>
    </ul>
    <p v-else class="sap-empty">当前平台尚未登记账号，点击「浏览器登录」或新增一个账号开始测试。</p>

    <div v-if="activeLoginEntry" class="sap-login-bar" role="status">
      <span class="sap-login-bar__msg">{{ activeLoginEntry.view.message }}</span>
      <div class="sap-login-bar__btns">
        <button
          v-if="platform === 'x' && activeLoginEntry.view.status === 'needs_human'"
          type="button"
          class="sap-mini sap-mini--warn"
          @click="emit('resume-login', activeLoginEntry.account.id)"
        >
          我已完成验证
        </button>
        <button type="button" class="sap-mini" @click="emit('cancel-login', activeLoginEntry.account.id)">
          取消
        </button>
      </div>
    </div>

    <div class="sap-actions">
      <button
        v-if="accounts.length === 0"
        type="button"
        class="sap-btn sap-btn--primary"
        :disabled="busyAccountId === '__create__'"
        @click="emit('quick-login')"
      >
        浏览器登录
      </button>
      <button type="button" class="sap-btn" @click="showAdd = !showAdd">
        {{ showAdd ? '收起表单' : '+ 新增账号' }}
      </button>
    </div>

    <div v-if="showAdd" class="sap-add">
      <div class="sap-add__row">
        <input v-model="addDraft.label" type="text" placeholder="备注名（可选，如 小号2）" />
        <select v-model="addDraft.role" aria-label="账号用途">
          <option value="worker">采集号</option>
          <option value="main">主号</option>
        </select>
      </div>
      <div v-if="platform === 'x'" class="sap-add__row">
        <input v-model="addDraft.email" type="email" placeholder="绑定邮箱（可选）" />
      </div>
      <div class="sap-add__row">
        <button
          type="button"
          class="sap-btn sap-btn--primary"
          :disabled="busyAccountId === '__create__'"
          @click="submitAdd(true)"
        >
          创建并登录
        </button>
        <button
          type="button"
          class="sap-btn"
          :disabled="busyAccountId === '__create__'"
          @click="submitAdd(false)"
        >
          仅创建
        </button>
      </div>
    </div>

    <p v-if="error" class="sap-err">{{ error }}</p>
    <p v-if="notice" class="sap-ok">{{ notice }}</p>

    <details v-if="accounts.length > 0" class="sap-details">
      <summary>{{ platform === 'x' ? 'Cookie 与自动凭据' : '快速粘贴 Cookie' }}</summary>
      <div class="sap-form">
        <select v-if="accounts.length > 1" v-model="cookieDraft.accountId" aria-label="目标账号">
          <option v-for="acc in accounts" :key="`${acc.platform}:${acc.id}`" :value="acc.id">
            {{ acc.label }}{{ acc.primaryName ? `（${acc.primaryName}）` : '' }}
          </option>
        </select>
        <div v-if="platform === 'x'" class="sap-cookie-grid">
          <input v-model="cookieDraft.authToken" type="password" autocomplete="off" placeholder="auth_token" />
          <input v-model="cookieDraft.ct0" type="password" autocomplete="off" placeholder="ct0" />
        </div>
        <input v-model="cookieDraft.cookie" type="password" autocomplete="off" placeholder="粘贴完整 Cookie 头" />
        <input
          v-if="platform === 'xiaohongshu'"
          v-model="cookieDraft.xsecToken"
          type="text"
          autocomplete="off"
          placeholder="xsec_token（可选）"
        />
        <button type="button" class="sap-btn" :disabled="!canSubmitCookie" @click="submitCookie">
          保存 Cookie
        </button>

        <XAutoAuthForm
          v-if="platform === 'x' && selectedTargetAccount"
          :has-auto-auth="selectedTargetAccount.hasAutoAuth"
          :auto-email-masked="selectedTargetAccount.autoEmailMasked"
          :has-auto-pin="selectedTargetAccount.hasAutoPin"
          :busy="busyAccountId === selectedTargetAccount.id"
          :disabled="isLoginRunning(selectedTargetAccount.id)"
          @save="(input) => emit('save-auto-auth', { accountId: selectedTargetAccount!.id, input })"
          @clear="emit('clear-auto-auth', selectedTargetAccount.id)"
        />
      </div>
    </details>
  </div>
</template>

<style scoped>
.sap { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
.sap-list {
  list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px;
  max-height: 200px; overflow-y: auto;
}
.sap-row {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 8px; border-radius: 7px; background: var(--os-bg-subtle); font-size: 12px;
}
.sap-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; overflow: hidden; }
.sap-line { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; min-width: 0; }
.sap-line strong { color: var(--os-text); white-space: nowrap; }
.sap-uid, .sap-sub { font-size: 11px; color: var(--os-text-3); }
.sap-sub { display: flex; flex-wrap: wrap; gap: 6px; }
.sap-role, .sap-def {
  padding: 1px 5px; border-radius: 4px; font-size: 10.5px; background: var(--gn-card); color: var(--os-text-2);
}
.sap-role.is-main { color: var(--os-primary); }
.sap-role.is-worker { color: var(--os-success); }
.sap-def { background: var(--os-text); color: var(--gn-card); }
.sap-health { font-size: 11px; color: var(--os-text-3); }
.sap-health.is-ready { color: var(--os-success); }
.sap-health.is-cooldown { color: var(--os-warn); }
.sap-health.is-expired,
.sap-health.is-suspended { color: var(--os-danger); }
.sap-health.is-suspended { font-weight: 600; }
.sap-restrict {
  padding: 0 5px; border-radius: 4px; font-size: 10px;
  background: var(--dsw-static-amber-100); color: var(--os-warn);
}
.sap-btns { display: flex; gap: 4px; flex: none; }
.sap-mini {
  height: 23px; padding: 0 7px; border: 1px solid var(--os-border); border-radius: 5px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11px; cursor: pointer;
}
.sap-mini--pri { border-color: var(--os-primary); color: var(--os-primary); }
.sap-mini--warn { border-color: transparent; background: var(--os-warn); color: #fff; }
.sap-mini:disabled { opacity: 0.55; cursor: not-allowed; }
.sap-empty { margin: 2px 0 0; font-size: 12px; color: var(--os-text-3); }
.sap-login-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 8px; border-radius: 7px; background: var(--os-bg-subtle); font-size: 11.5px; color: var(--os-primary);
}
.sap-login-bar__msg { min-width: 0; flex: 1; }
.sap-login-bar__btns { display: flex; gap: 4px; flex: none; }
.sap-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.sap-btn {
  height: 29px; padding: 0 11px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.sap-btn--primary { border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500; }
.sap-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.sap-add {
  display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px dashed var(--os-border); border-radius: 8px;
}
.sap-add__row { display: flex; gap: 6px; align-items: center; }
.sap-cookie-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.sap-add__row input,
.sap-add__row select,
.sap-cookie-grid input,
.sap-form input,
.sap-form select {
  flex: 1; min-width: 0; height: 28px; padding: 0 8px; border: 1px solid var(--os-border);
  border-radius: 6px; background: var(--os-bg); color: var(--os-text); font-size: 12px; outline: none;
}
.sap-err { margin: 0; font-size: 12px; color: var(--os-danger); }
.sap-ok { margin: 0; font-size: 12px; color: var(--os-success); }
.sap-details summary { font-size: 12px; color: var(--os-text-3); cursor: pointer; user-select: none; }
.sap-form { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
</style>
