<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type {
  PlatformAccountRole,
  PlatformAccountView,
  SocialAccountPlatform
} from '@/api/platform-accounts'
import type { PlatformLoginView } from '@/api/resources'

const props = defineProps<{
  platform: SocialAccountPlatform
  accounts: PlatformAccountView[]
  activeLogins: Record<string, PlatformLoginView>
  busyAccountId: string | null
  verifyingId: string | null
  verifyingAll: boolean
  error: string | null
  notice: string | null
}>()

const emit = defineEmits<{
  (event: 'login', id: string): void
  (event: 'cancel-login', id: string): void
  (event: 'verify', id: string): void
  (event: 'set-default', id: string): void
  (event: 'reset-health', id: string): void
  (event: 'create-and-login', payload: { label?: string; role: PlatformAccountRole }): void
  (event: 'create-only', payload: { label?: string; role: PlatformAccountRole }): void
  (event: 'quick-login'): void
  (event: 'save-cookie', payload: { accountId: string; cookie: string; xsecToken?: string }): void
}>()

const showAdd = ref(false)
const addDraft = reactive<{ label: string; role: PlatformAccountRole }>({ label: '', role: 'worker' })
const cookieDraft = reactive<{ accountId: string; cookie: string; xsecToken: string }>({
  accountId: '',
  cookie: '',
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

const activeLoginEntry = computed(() => {
  for (const acc of props.accounts) {
    const view = props.activeLogins[acc.id]
    if (view && (view.status === 'pending' || view.status === 'needs_human')) {
      return { account: acc, view }
    }
  }
  return null
})

function isLoginRunning(id: string): boolean {
  const s = props.activeLogins[id]?.status
  return s === 'pending' || s === 'needs_human'
}

function healthLabel(acc: PlatformAccountView): string {
  if (!acc.hasCookie) return '未登录'
  if (acc.healthStatus === 'cooldown') return '冷却'
  if (acc.healthStatus === 'expired') return '失效'
  if (acc.healthStatus === 'unknown') return '待校验'
  return '可用'
}

function formatShortTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function metaBadges(acc: PlatformAccountView): string[] {
  const m = acc.loginMeta
  const tags: string[] = []
  if (typeof m.level === 'number') tags.push(`LV${m.level}`)
  if (typeof m.levelName === 'string' && m.levelName) tags.push(m.levelName)
  if (typeof m.vipLabel === 'string' && m.vipLabel) tags.push(m.vipLabel)
  else if (m.isVip === true) tags.push('大会员')
  if (m.isPlus === true) tags.push('PLUS会员')
  if (typeof m.redId === 'string' && m.redId) tags.push(`红书号:${m.redId}`)
  return tags
}

function submitAdd(loginNow: boolean) {
  const payload = {
    ...(addDraft.label.trim() ? { label: addDraft.label.trim() } : {}),
    role: addDraft.role
  }
  addDraft.label = ''
  showAdd.value = false
  if (loginNow) emit('create-and-login', payload)
  else emit('create-only', payload)
}

function submitCookie() {
  const targetId = cookieDraft.accountId || props.accounts[0]?.id
  if (!targetId || !cookieDraft.cookie.trim()) return
  emit('save-cookie', {
    accountId: targetId,
    cookie: cookieDraft.cookie.trim(),
    ...(cookieDraft.xsecToken.trim() ? { xsecToken: cookieDraft.xsecToken.trim() } : {})
  })
  cookieDraft.cookie = ''
  cookieDraft.xsecToken = ''
}
</script>

<template>
  <div class="sap">
    <ul v-if="accounts.length > 0" class="sap-list">
      <li v-for="acc in accounts" :key="acc.id" class="sap-row">
        <div class="sap-info">
          <div class="sap-line">
            <span class="sap-role" :class="`is-${acc.role}`">
              {{ acc.role === 'main' ? '主号' : '采集' }}
            </span>
            <strong>{{ acc.nickname || acc.handle || acc.label }}</strong>
            <span v-if="acc.accountUid" class="sap-uid">UID {{ acc.accountUid }}</span>
            <span v-if="acc.isDefault" class="sap-def">默认</span>
            <span class="sap-health" :class="`is-${acc.healthStatus}`">{{ healthLabel(acc) }}</span>
          </div>
          <div class="sap-sub">
            <span>{{ acc.label }}</span>
            <span v-for="tag in metaBadges(acc)" :key="tag">{{ tag }}</span>
            <span v-if="acc.lastLoginAt">登录 {{ formatShortTime(acc.lastLoginAt) }}</span>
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
    <p v-else class="sap-empty">当前平台尚未登记测试账号，点击「浏览器登录」或新增一个账号开始测试。</p>

    <div v-if="activeLoginEntry" class="sap-login-bar" role="status">
      <span>{{ activeLoginEntry.view.message }}</span>
      <button type="button" class="sap-mini" @click="emit('cancel-login', activeLoginEntry.account.id)">
        取消
      </button>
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
      <summary>快速粘贴 Cookie</summary>
      <div class="sap-form">
        <select v-if="accounts.length > 1" v-model="cookieDraft.accountId" aria-label="目标账号">
          <option v-for="acc in accounts" :key="acc.id" :value="acc.id">
            {{ acc.label }}{{ acc.nickname ? `（${acc.nickname}）` : '' }}
          </option>
        </select>
        <input v-model="cookieDraft.cookie" type="password" autocomplete="off" placeholder="粘贴完整 Cookie 头" />
        <input
          v-if="platform === 'xiaohongshu'"
          v-model="cookieDraft.xsecToken"
          type="text"
          autocomplete="off"
          placeholder="xsec_token（可选）"
        />
        <button
          type="button"
          class="sap-btn"
          :disabled="!cookieDraft.cookie.trim() || busyAccountId !== null"
          @click="submitCookie"
        >
          保存 Cookie
        </button>
      </div>
    </details>
  </div>
</template>

<style scoped>
.sap { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
.sap-list {
  list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px;
  max-height: 190px; overflow-y: auto;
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
.sap-health.is-expired { color: var(--os-danger); }
.sap-btns { display: flex; gap: 4px; flex: none; }
.sap-mini {
  height: 23px; padding: 0 7px; border: 1px solid var(--os-border); border-radius: 5px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11px; cursor: pointer;
}
.sap-mini--pri { border-color: var(--os-primary); color: var(--os-primary); }
.sap-mini:disabled { opacity: 0.55; cursor: not-allowed; }
.sap-empty { margin: 2px 0 0; font-size: 12px; color: var(--os-text-3); }
.sap-login-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 8px; border-radius: 7px; background: var(--os-bg-subtle); font-size: 11.5px; color: var(--os-primary);
}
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
.sap-add__row input, .sap-add__row select, .sap-form input, .sap-form select {
  flex: 1; min-width: 0; height: 28px; padding: 0 8px; border: 1px solid var(--os-border);
  border-radius: 6px; background: var(--os-bg); color: var(--os-text); font-size: 12px; outline: none;
}
.sap-err { margin: 0; font-size: 12px; color: var(--os-danger); }
.sap-ok { margin: 0; font-size: 12px; color: var(--os-success); }
.sap-details summary { font-size: 12px; color: var(--os-text-3); cursor: pointer; user-select: none; }
.sap-form { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
</style>
