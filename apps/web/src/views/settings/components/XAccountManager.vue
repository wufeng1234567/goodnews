<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useDelayedLoading } from '@/composables/useDelayedLoading'
import { useXAccounts } from '@/composables/useXAccounts'
import type { XAccountRole, XAccountView } from '@/api/x-accounts'
import XAutoAuthForm from './XAutoAuthForm.vue'

const {
  accounts,
  scheduler,
  summary,
  loading,
  busyAccountId,
  verifyingId,
  verifyingAll,
  savingScheduler,
  error,
  notice,
  activeLogins,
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
  resetHealth,
  remove,
  saveScheduler
} = useXAccounts()

const showAddForm = ref(false)
const showSkeleton = useDelayedLoading(loading, 180)
const addDraft = reactive<{ label: string; role: XAccountRole; email: string; cookie: string }>({
  label: '',
  role: 'worker',
  email: '',
  cookie: ''
})

const cookieDrafts = reactive<Record<string, { authToken: string; ct0: string; cookie: string }>>({})
const labelEditing = ref<Record<string, string>>({})
const emailEditing = ref<Record<string, string>>({})
const brokenAvatars = reactive<Record<string, boolean>>({})
const toast = ref('')
let cookieRefreshTimer: ReturnType<typeof setTimeout> | null = null

function getCookieDraft(id: string) {
  if (!cookieDrafts[id]) {
    cookieDrafts[id] = { authToken: '', ct0: '', cookie: '' }
  }
  return cookieDrafts[id]
}

function showToast(text: string) {
  toast.value = text
  window.setTimeout(() => {
    if (toast.value === text) toast.value = ''
  }, 1800)
}

function avatarInitial(acc: XAccountView): string {
  const ch = (acc.handle || acc.displayName || acc.label || 'X').trim()[0]
  return (ch || 'X').toUpperCase()
}

function isLoginRunning(id: string): boolean {
  const s = activeLogins.value[id]?.status
  return s === 'pending' || s === 'needs_human'
}

function healthLabel(acc: XAccountView): string {
  if (!acc.hasCookie) return '未登录'
  if (acc.healthStatus === 'suspended') return '已冻结'
  if (acc.healthStatus === 'cooldown') return '冷却中'
  if (acc.healthStatus === 'expired') return '已失效'
  return '正常'
}

function cooldownRemainText(until: string | null): string {
  if (!until) return ''
  const mins = Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 60_000))
  return `剩余约 ${mins} 分钟`
}

async function submitAddAccount() {
  const created = await addAccount({
    label: addDraft.label.trim() || undefined,
    role: addDraft.role,
    email: addDraft.email.trim() || undefined,
    cookie: addDraft.cookie.trim() || undefined
  })
  if (!created) return
  addDraft.label = ''
  addDraft.role = 'worker'
  addDraft.email = ''
  addDraft.cookie = ''
  showAddForm.value = false
}

async function submitAccountCookie(id: string) {
  const draft = getCookieDraft(id)
  let cookie = draft.cookie.trim()
  if (!cookie && draft.authToken.trim() && draft.ct0.trim()) {
    cookie = `auth_token=${draft.authToken.trim()}; ct0=${draft.ct0.trim()}`
  }
  const ok = await saveCookie(id, cookie)
  if (!ok) return
  draft.authToken = ''
  draft.ct0 = ''
  draft.cookie = ''
  const acc = accounts.value.find((a) => a.id === id)
  if (acc && (!acc.handle || !acc.email)) {
    if (cookieRefreshTimer) clearTimeout(cookieRefreshTimer)
    cookieRefreshTimer = setTimeout(() => {
      cookieRefreshTimer = null
      void load()
    }, 1200)
  }
}

function startRename(acc: XAccountView) {
  labelEditing.value = { ...labelEditing.value, [acc.id]: acc.label }
}

async function commitRename(acc: XAccountView) {
  const val = labelEditing.value[acc.id]?.trim()
  const rest = { ...labelEditing.value }
  delete rest[acc.id]
  labelEditing.value = rest
  if (!val || val === acc.label) return
  await updateMeta(acc.id, { label: val })
}

function startEmailEdit(acc: XAccountView) {
  emailEditing.value = { ...emailEditing.value, [acc.id]: acc.email ?? '' }
}

function cancelEmailEdit(id: string) {
  const rest = { ...emailEditing.value }
  delete rest[id]
  emailEditing.value = rest
}

async function commitEmail(acc: XAccountView) {
  const raw = emailEditing.value[acc.id]
  if (raw === undefined) return
  const val = raw.trim()
  cancelEmailEdit(acc.id)
  if ((val || null) === (acc.email ?? null)) return
  await updateMeta(acc.id, { email: val || null })
}

async function copyEmail(email: string) {
  try {
    await navigator.clipboard.writeText(email)
    showToast('已复制邮箱')
  } catch {
    showToast('复制失败')
  }
}

async function handleVerifyOne(id: string) {
  delete brokenAvatars[id]
  await verify(id)
}

async function handleVerifyAll() {
  for (const key of Object.keys(brokenAvatars)) delete brokenAvatars[key]
  await verifyAll(false)
}

onMounted(() => {
  void load()
})

onBeforeUnmount(() => {
  if (cookieRefreshTimer) clearTimeout(cookieRefreshTimer)
})
</script>

<template>
  <article class="xm-wrap">
    <header class="xm-head">
      <div>
        <strong>X (Twitter) 多账号池与调度（高风险可选）</strong>
        <p>请勿绑定主力号或未绑手机新号跑自动搜索；重点博主与全网搜推荐走上方免登录方案。</p>
      </div>
      <div class="xm-head__right">
        <span class="xm-summary">
          可用 {{ summary.ready }}/{{ summary.total }} · 采集号 {{ summary.workersReady }}
          <template v-if="summary.ready > 0"> · 搜索可用 {{ summary.searchOk }}</template>
          <template v-if="summary.suspended > 0"> · 已冻结 {{ summary.suspended }}</template>
        </span>
        <button
          type="button"
          class="xm-btn"
          :disabled="verifyingAll || accounts.every((a) => !a.hasCookie)"
          @click="handleVerifyAll"
        >
          {{ verifyingAll ? '批量校验中…' : '一键校验全部' }}
        </button>
        <button type="button" class="xm-btn xm-btn--primary" @click="showAddForm = !showAddForm">
          {{ showAddForm ? '收起' : '+ 新增账号' }}
        </button>
      </div>
    </header>

    <div class="xm-sched">
      <label class="xm-sched__item" title="同机共用代理 IP，建议保持 1~2 防连坐限流">
        <span>最大并发</span>
        <select
          :value="scheduler.maxConcurrent"
          :disabled="savingScheduler"
          @change="saveScheduler({ maxConcurrent: Number(($event.target as HTMLSelectElement).value) })"
        >
          <option :value="1">1 路</option>
          <option :value="2">2 路</option>
          <option :value="3">3 路</option>
          <option :value="4">4 路</option>
        </select>
      </label>

      <label class="xm-sched__item" title="429 限流后初始退避时间，连续限流将指数翻倍">
        <span>429 冷却</span>
        <select
          :value="scheduler.cooldownBaseMinutes"
          :disabled="savingScheduler"
          @change="saveScheduler({ cooldownBaseMinutes: Number(($event.target as HTMLSelectElement).value) })"
        >
          <option :value="10">10 分钟</option>
          <option :value="15">15 分钟</option>
          <option :value="30">30 分钟</option>
          <option :value="60">60 分钟</option>
        </select>
      </label>

      <label class="xm-sched__check" title="关闭后公开抓取严格只用采集号，保护主号不触发搜索风控">
        <input
          type="checkbox"
          :checked="scheduler.allowMainFallback"
          :disabled="savingScheduler"
          @change="saveScheduler({ allowMainFallback: ($event.target as HTMLInputElement).checked })"
        />
        <span>采集号不可用时允许主号兜底</span>
      </label>
    </div>

    <div v-if="showAddForm" class="xm-add">
      <input v-model="addDraft.label" type="text" placeholder="备注名（如 采集号2 / 小号A）" />
      <select v-model="addDraft.role">
        <option value="worker">采集号 · 公开检索</option>
        <option value="main">主号 · 个人关注</option>
      </select>
      <input v-model="addDraft.email" type="email" placeholder="绑定邮箱（可选，校验可自动识别）" />
      <input v-model="addDraft.cookie" type="password" placeholder="可选：直接粘贴 Cookie" />
      <button
        type="button"
        class="xm-btn xm-btn--primary"
        :disabled="busyAccountId === '__create__'"
        @click="submitAddAccount"
      >
        创建账号
      </button>
    </div>

    <p v-if="error" class="xm-err">{{ error }}</p>
    <p v-if="notice" class="xm-ok">{{ notice }}</p>
    <ul v-if="showSkeleton && accounts.length === 0" class="xm-skeletons" aria-busy="true">
      <li v-for="n in 2" :key="n" class="xm-sk-card" />
    </ul>

    <div v-if="accounts.length === 0 && !loading" class="xm-empty">
      暂无 X 账号，点击右上角「+ 新增账号」开始登录。
    </div>

    <ul v-else class="xm-list">
      <li v-for="acc in accounts" :key="acc.id" class="xm-card" :class="{ 'is-off': !acc.enabled }">
        <div class="xm-card__top">
          <div class="xm-card__id">
            <img
              v-if="acc.avatarUrl && !brokenAvatars[acc.id]"
              :src="acc.avatarUrl"
              :alt="acc.handle ?? acc.label"
              class="xm-avatar"
              @error="brokenAvatars[acc.id] = true"
            />
            <span v-else class="xm-avatar xm-avatar--fallback">{{ avatarInitial(acc) }}</span>

            <span class="xm-role" :class="`is-${acc.role}`">
              {{ acc.role === 'main' ? '主号' : '采集号' }}
            </span>
            <strong v-if="acc.handle" class="xm-handle">@{{ acc.handle }}</strong>
            <span v-else class="xm-handle xm-handle--muted">待识别 @handle</span>
            <span v-if="acc.displayName" class="xm-name">{{ acc.displayName }}</span>

            <template v-if="labelEditing[acc.id] !== undefined">
              <input
                v-model="labelEditing[acc.id]"
                class="xm-rename"
                @keyup.enter="commitRename(acc)"
                @blur="commitRename(acc)"
              />
            </template>
            <button v-else type="button" class="xm-label-btn" title="点击修改备注名称" @click="startRename(acc)">
              {{ acc.label }}
            </button>

            <span v-if="acc.isDefault" class="xm-default-tag">默认</span>
          </div>

          <div class="xm-card__meta">
            <span class="xm-health" :class="`is-${acc.healthStatus}`">
              {{ healthLabel(acc) }}
              <template v-if="acc.healthStatus === 'cooldown' && acc.cooldownUntil">
                · {{ cooldownRemainText(acc.cooldownUntil) }}
              </template>
            </span>
            <span
              v-if="acc.hasCookie && acc.healthStatus !== 'suspended' && acc.searchStatus === 'restricted'"
              class="xm-search-tag is-restricted"
              title="该号 X 搜索接口受限；个人关注与博主主页仍可用，公开搜索优先调度其他采集号"
            >
              搜索受限
            </span>
            <span v-else-if="acc.hasCookie && acc.searchStatus === 'ok'" class="xm-search-tag is-ok">
              搜索可用
            </span>
            <span class="xm-stat">今日 {{ acc.requestsToday }} 次</span>
          </div>
        </div>

        <div class="xm-card__sub">
          <template v-if="emailEditing[acc.id] !== undefined">
            <input
              v-model="emailEditing[acc.id]"
              type="email"
              class="xm-email-input"
              placeholder="输入绑定邮箱，留空清除"
              @keyup.enter="commitEmail(acc)"
              @keyup.esc="cancelEmailEdit(acc.id)"
              @blur="commitEmail(acc)"
            />
          </template>
          <template v-else-if="acc.email">
            <button type="button" class="xm-email-pill" title="点击复制邮箱" @click="copyEmail(acc.email)">
              {{ acc.email }}
            </button>
            <button type="button" class="xm-sub-btn" title="修改邮箱" @click="startEmailEdit(acc)">
              改
            </button>
          </template>
          <template v-else>
            <button type="button" class="xm-sub-btn" @click="startEmailEdit(acc)">
              + 填写邮箱
            </button>
            <span v-if="acc.hasCookie" class="xm-sub-hint">校验后自动读取邮箱</span>
          </template>
        </div>

        <p v-if="acc.lastError" class="xm-card__err">{{ acc.lastError }}</p>

        <div v-if="activeLogins[acc.id] && isLoginRunning(acc.id)" class="xm-login-state">
          <span>{{ activeLogins[acc.id]?.message }}</span>
          <div class="xm-login-state__btns">
            <button
              v-if="activeLogins[acc.id]?.status === 'needs_human'"
              type="button"
              class="xm-btn xm-btn--warn"
              @click="resumeLogin(acc.id)"
            >
              我已完成验证
            </button>
            <button type="button" class="xm-btn" @click="cancelLogin(acc.id)">取消</button>
          </div>
        </div>

        <div class="xm-card__actions">
          <button
            type="button"
            class="xm-btn xm-btn--primary"
            :disabled="busyAccountId === acc.id || isLoginRunning(acc.id)"
            @click="startLogin(acc.id)"
          >
            {{ acc.hasCookie ? '浏览器重登' : '浏览器登录' }}
          </button>

          <button
            v-if="acc.hasCookie"
            type="button"
            class="xm-btn"
            :disabled="verifyingId === acc.id || verifyingAll || isLoginRunning(acc.id)"
            @click="handleVerifyOne(acc.id)"
          >
            {{ verifyingId === acc.id ? '校验中…' : '校验身份' }}
          </button>

          <button v-if="acc.healthStatus === 'cooldown' || acc.healthStatus === 'expired'" type="button" class="xm-btn" @click="resetHealth(acc.id)">
            恢复可用
          </button>

          <button type="button" class="xm-btn" @click="updateMeta(acc.id, { role: acc.role === 'main' ? 'worker' : 'main' })">
            切为{{ acc.role === 'main' ? '采集号' : '主号' }}
          </button>

          <button v-if="!acc.isDefault" type="button" class="xm-btn" @click="updateMeta(acc.id, { isDefault: true })">
            设为默认
          </button>

          <button type="button" class="xm-btn" @click="updateMeta(acc.id, { enabled: !acc.enabled })">
            {{ acc.enabled ? '停用' : '启用' }}
          </button>

          <button type="button" class="xm-btn xm-btn--danger" :disabled="isLoginRunning(acc.id)" @click="remove(acc.id)">
            删除
          </button>
        </div>

        <details class="xm-details">
          <summary>手动粘贴 Cookie / 独立自动凭据</summary>
          <div class="xm-subforms">
            <div class="xm-cookie-form">
              <div class="xm-cookie-grid">
                <input v-model="getCookieDraft(acc.id).authToken" type="password" autocomplete="off" placeholder="auth_token" />
                <input v-model="getCookieDraft(acc.id).ct0" type="password" autocomplete="off" placeholder="ct0" />
              </div>
              <div class="xm-cookie-row">
                <input v-model="getCookieDraft(acc.id).cookie" type="password" autocomplete="off" placeholder="或粘贴完整 Cookie 头" />
                <button type="button" class="xm-btn" :disabled="busyAccountId === acc.id" @click="submitAccountCookie(acc.id)">
                  保存 Cookie
                </button>
              </div>
            </div>

            <XAutoAuthForm
              :has-auto-auth="acc.hasAutoAuth"
              :auto-email-masked="acc.autoEmailMasked"
              :has-auto-pin="acc.hasAutoPin"
              :busy="busyAccountId === acc.id"
              :disabled="isLoginRunning(acc.id)"
              @save="(payload) => saveAutoAuth(acc.id, payload)"
              @clear="clearAutoAuth(acc.id)"
            />
          </div>
        </details>
      </li>
    </ul>

    <Teleport to="body">
      <p v-if="toast" class="xm-toast" role="status">{{ toast }}</p>
    </Teleport>
  </article>
</template>

<style scoped src="./x-account-manager.css"></style>
