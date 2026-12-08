<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useDelayedLoading } from '@/composables/useDelayedLoading'
import { usePlatformAccounts } from '@/composables/usePlatformAccounts'
import type {
  PlatformAccountRole,
  PlatformAccountView,
  SocialAccountPlatform
} from '@/api/platform-accounts'

const PLATFORM_TABS: Array<{ id: 'all' | SocialAccountPlatform; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'bilibili', label: 'B站' },
  { id: 'douyin', label: '抖音' },
  { id: 'xiaohongshu', label: '小红书' },
  { id: 'taobao', label: '淘宝天猫' },
  { id: 'jd', label: '京东' }
]

const PLATFORM_LABEL: Record<SocialAccountPlatform, string> = {
  bilibili: 'B站',
  douyin: '抖音',
  xiaohongshu: '小红书',
  taobao: '淘宝天猫',
  jd: '京东'
}

const {
  accounts,
  byPlatform,
  summary,
  loading,
  busyAccountId,
  verifyingId,
  verifyingAll,
  error,
  notice,
  activeLogins,
  load,
  addAccount,
  updateMeta,
  startLogin,
  cancelLogin,
  saveCookie,
  clearCookie,
  verify,
  verifyAll,
  resetHealth,
  remove
} = usePlatformAccounts()

const activePlatform = ref<'all' | SocialAccountPlatform>('all')
const showAddForm = ref(false)
const showSkeleton = useDelayedLoading(loading, 180)
const addDraft = reactive<{
  platform: SocialAccountPlatform
  label: string
  role: PlatformAccountRole
  cookie: string
}>({
  platform: 'jd',
  label: '',
  role: 'worker',
  cookie: ''
})

const cookieDrafts = reactive<Record<string, { cookie: string; xsecToken: string }>>({})
const labelEditing = ref<Record<string, string>>({})
const brokenAvatars = reactive<Record<string, boolean>>({})
const toast = ref('')

watch(activePlatform, (next) => {
  if (next !== 'all') addDraft.platform = next
})

const visibleAccounts = computed(() =>
  activePlatform.value === 'all'
    ? accounts.value
    : accounts.value.filter((a) => a.platform === activePlatform.value)
)

function getCookieDraft(id: string) {
  if (!cookieDrafts[id]) cookieDrafts[id] = { cookie: '', xsecToken: '' }
  return cookieDrafts[id]
}

function showToast(text: string) {
  toast.value = text
  window.setTimeout(() => {
    if (toast.value === text) toast.value = ''
  }, 1800)
}

function avatarInitial(acc: PlatformAccountView): string {
  const ch = (acc.nickname || acc.handle || acc.label || PLATFORM_LABEL[acc.platform]).trim()[0]
  return (ch || 'U').toUpperCase()
}

function isLoginRunning(id: string): boolean {
  const s = activeLogins.value[id]?.status
  return s === 'pending' || s === 'needs_human'
}

function healthLabel(acc: PlatformAccountView): string {
  if (!acc.hasCookie) return '未登录'
  if (acc.healthStatus === 'cooldown') return '冷却中'
  if (acc.healthStatus === 'expired') return '已失效'
  if (acc.healthStatus === 'unknown') return '待校验'
  return '可用'
}

function cooldownRemainText(until: string | null): string {
  if (!until) return ''
  const mins = Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 60_000))
  return `剩余约 ${mins} 分钟`
}

function formatShortTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatMetaTags(acc: PlatformAccountView): string[] {
  const m = acc.loginMeta
  const tags: string[] = []
  if (typeof m.level === 'number') tags.push(`LV${m.level}`)
  if (typeof m.levelName === 'string' && m.levelName) tags.push(m.levelName)
  if (typeof m.vipLabel === 'string' && m.vipLabel) tags.push(m.vipLabel)
  else if (m.isVip === true) tags.push('大会员')
  if (m.isPlus === true) tags.push('PLUS会员')
  if (typeof m.redId === 'string' && m.redId) tags.push(`红书号:${m.redId}`)
  if (typeof m.mobile === 'string' && m.mobile) tags.push(`手机:${m.mobile}`)
  if (m.hasMtopToken === true) tags.push('MTOP签名')
  return tags
}

async function copyIdentity(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    showToast(`已复制：${text}`)
  } catch {
    showToast('复制失败')
  }
}

async function submitAddAccount(andLogin: boolean) {
  const created = await addAccount({
    platform: addDraft.platform,
    label: addDraft.label.trim() || undefined,
    role: addDraft.role,
    cookie: addDraft.cookie.trim() || undefined
  })
  if (!created) return
  activePlatform.value = created.platform
  addDraft.label = ''
  addDraft.cookie = ''
  showAddForm.value = false
  if (andLogin && !created.hasCookie) {
    await startLogin(created.id)
  }
}

async function submitAccountCookie(acc: PlatformAccountView) {
  const draft = getCookieDraft(acc.id)
  const ok = await saveCookie(acc.id, draft.cookie, draft.xsecToken)
  if (!ok) return
  draft.cookie = ''
  draft.xsecToken = ''
}

function startRename(acc: PlatformAccountView) {
  labelEditing.value = { ...labelEditing.value, [acc.id]: acc.label }
}

async function commitRename(acc: PlatformAccountView) {
  const val = labelEditing.value[acc.id]?.trim()
  const rest = { ...labelEditing.value }
  delete rest[acc.id]
  labelEditing.value = rest
  if (!val || val === acc.label) return
  await updateMeta(acc.id, { label: val })
}

onMounted(() => {
  void load()
})
</script>

<template>
  <article class="xm-wrap">
    <header class="xm-head">
      <div>
        <strong>五大平台账号池</strong>
        <p>为 B站、抖音、小红书、淘宝天猫、京东登记多个测试账号，独立隔离目录并记录真实登录信息。</p>
      </div>
      <div class="xm-head__right">
        <span class="xm-summary">
          可用 {{ summary.ready }}/{{ summary.total }}
          <template v-if="summary.expired > 0"> · 失效 {{ summary.expired }}</template>
          <template v-if="summary.cooldown > 0"> · 冷却 {{ summary.cooldown }}</template>
        </span>
        <button
          type="button"
          class="xm-btn"
          :disabled="verifyingAll || visibleAccounts.every((a) => !a.hasCookie)"
          title="逐个探测当前列表账号的在线状态并补全昵称/UID"
          @click="verifyAll(activePlatform === 'all' ? undefined : activePlatform)"
        >
          {{ verifyingAll ? '校验中…' : '一键校验' }}
        </button>
        <button type="button" class="xm-btn xm-btn--primary" @click="showAddForm = !showAddForm">
          {{ showAddForm ? '收起' : '+ 新增账号' }}
        </button>
      </div>
    </header>

    <div class="pp-tabs" role="tablist" aria-label="筛选平台账号">
      <button
        v-for="tab in PLATFORM_TABS"
        :key="tab.id"
        type="button"
        role="tab"
        class="pp-tab"
        :class="{ 'is-active': activePlatform === tab.id }"
        :aria-selected="activePlatform === tab.id"
        @click="activePlatform = tab.id"
      >
        <span>{{ tab.label }}</span>
        <span class="pp-tab__n">
          {{
            tab.id === 'all'
              ? `${summary.ready}/${summary.total}`
              : `${byPlatform[tab.id].ready}/${byPlatform[tab.id].total}`
          }}
        </span>
      </button>
    </div>

    <div v-if="showAddForm" class="xm-add">
      <select v-model="addDraft.platform" aria-label="选择平台">
        <option v-for="(label, key) in PLATFORM_LABEL" :key="key" :value="key">
          {{ label }}
        </option>
      </select>
      <input v-model="addDraft.label" type="text" placeholder="备注名（如 京东测试号 / 小红书小号）" />
      <select v-model="addDraft.role" aria-label="账号用途">
        <option value="worker">采集号 · 优先用于测试采集</option>
        <option value="main">主号 · 个人账号</option>
      </select>
      <input v-model="addDraft.cookie" type="password" placeholder="可选：直接粘贴 Cookie" />
      <button
        type="button"
        class="xm-btn xm-btn--primary"
        :disabled="busyAccountId === '__create__'"
        title="创建账号并立即打开独立浏览器完成扫码或密码登录"
        @click="submitAddAccount(true)"
      >
        创建并登录
      </button>
      <button
        type="button"
        class="xm-btn"
        :disabled="busyAccountId === '__create__'"
        @click="submitAddAccount(false)"
      >
        仅创建
      </button>
    </div>

    <p v-if="error" class="xm-err">{{ error }}</p>
    <p v-if="notice" class="xm-ok">{{ notice }}</p>
    <ul v-if="showSkeleton && accounts.length === 0" class="xm-skeletons" aria-busy="true">
      <li v-for="n in 2" :key="n" class="xm-sk-card" />
    </ul>

    <div v-if="visibleAccounts.length === 0 && !loading" class="xm-empty">
      当前暂无{{ activePlatform === 'all' ? '平台' : PLATFORM_LABEL[activePlatform] }}账号，点击右上角「+ 新增账号」即可登录并记录信息。
    </div>

    <ul v-else class="xm-list">
      <li v-for="acc in visibleAccounts" :key="acc.id" class="xm-card" :class="{ 'is-off': !acc.enabled }">
        <div class="xm-card__top">
          <div class="xm-card__id">
            <img
              v-if="acc.avatarUrl && !brokenAvatars[acc.id]"
              :src="acc.avatarUrl"
              :alt="acc.nickname ?? acc.label"
              class="xm-avatar"
              @error="brokenAvatars[acc.id] = true"
            />
            <span v-else class="xm-avatar xm-avatar--fallback">{{ avatarInitial(acc) }}</span>

            <span class="pp-plat">{{ PLATFORM_LABEL[acc.platform] }}</span>
            <span class="xm-role" :class="`is-${acc.role}`">
              {{ acc.role === 'main' ? '主号' : '采集号' }}
            </span>

            <strong v-if="acc.nickname" class="xm-handle">{{ acc.nickname }}</strong>
            <span v-else-if="acc.handle" class="xm-handle">{{ acc.handle }}</span>
            <span v-else class="xm-handle xm-handle--muted">待识别昵称</span>

            <button
              v-if="acc.accountUid || acc.handle"
              type="button"
              class="xm-email-pill"
              title="点击复制账号 UID / PIN"
              @click="copyIdentity(acc.accountUid ?? acc.handle ?? '')"
            >
              UID: {{ acc.accountUid ?? acc.handle }}
            </button>

            <template v-if="labelEditing[acc.id] !== undefined">
              <input
                v-model="labelEditing[acc.id]"
                class="xm-rename"
                @keyup.enter="commitRename(acc)"
                @blur="commitRename(acc)"
              />
            </template>
            <button v-else type="button" class="xm-label-btn" title="点击修改备注名" @click="startRename(acc)">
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
            <span class="xm-stat">今日 {{ acc.requestsToday }} 次</span>
          </div>
        </div>

        <div class="xm-card__sub">
          <span v-for="tag in formatMetaTags(acc)" :key="tag" class="pp-meta-chip">{{ tag }}</span>
          <span v-if="acc.cookieKeys.length > 0" class="pp-meta-chip">
            Cookie: {{ acc.cookieKeys.join(', ') }}
          </span>
          <span class="pp-meta-chip" title="隔离的 Chromium 用户配置目录">
            目录: {{ acc.profileDirName }}
          </span>
          <span v-if="acc.lastLoginAt" class="xm-sub-hint">登录于 {{ formatShortTime(acc.lastLoginAt) }}</span>
          <span v-if="acc.lastCheckedAt" class="xm-sub-hint">校验于 {{ formatShortTime(acc.lastCheckedAt) }}</span>
        </div>

        <p v-if="acc.lastError" class="xm-card__err">{{ acc.lastError }}</p>

        <div v-if="activeLogins[acc.id] && isLoginRunning(acc.id)" class="xm-login-state">
          <span>{{ activeLogins[acc.id]?.message }}</span>
          <div class="xm-login-state__btns">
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
            title="向平台探测当前 Cookie 是否有效并更新昵称/会员/UID"
            @click="verify(acc.id)"
          >
            {{ verifyingId === acc.id ? '校验中…' : '测试校验' }}
          </button>

          <button
            v-if="acc.healthStatus === 'cooldown' || acc.healthStatus === 'expired'"
            type="button"
            class="xm-btn"
            @click="resetHealth(acc.id)"
          >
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
          <summary>手动粘贴 Cookie / 清除凭据</summary>
          <div class="xm-subforms">
            <div class="xm-cookie-form">
              <div class="xm-cookie-row">
                <input
                  v-model="getCookieDraft(acc.id).cookie"
                  type="password"
                  autocomplete="off"
                  :placeholder="acc.cookieMasked ? `已保存（${acc.cookieMasked}），粘贴新 Cookie 可覆盖` : '粘贴完整 Cookie 头'"
                />
                <input
                  v-if="acc.platform === 'xiaohongshu'"
                  v-model="getCookieDraft(acc.id).xsecToken"
                  type="text"
                  autocomplete="off"
                  placeholder="xsec_token（可选）"
                />
                <button
                  type="button"
                  class="xm-btn"
                  :disabled="busyAccountId === acc.id"
                  @click="submitAccountCookie(acc)"
                >
                  保存 Cookie
                </button>
                <button
                  v-if="acc.hasCookie"
                  type="button"
                  class="xm-btn xm-btn--danger"
                  :disabled="busyAccountId === acc.id"
                  @click="clearCookie(acc.id)"
                >
                  清除
                </button>
              </div>
            </div>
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
<style scoped>
.pp-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.pp-tab {
  display: inline-flex; align-items: center; gap: 5px; height: 27px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 999px; background: var(--os-bg);
  color: var(--os-text-2); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.pp-tab:hover { border-color: var(--os-primary); color: var(--os-primary); }
.pp-tab.is-active { border-color: transparent; background: var(--os-text); color: var(--gn-card); font-weight: 500; }
.pp-tab__n { font-size: 11px; opacity: 0.78; font-variant-numeric: tabular-nums; }
.pp-plat {
  padding: 1px 7px; border-radius: 6px; background: var(--os-bg-subtle);
  color: var(--os-text-2); font-size: 11px; font-weight: 600; white-space: nowrap;
}
.pp-meta-chip {
  padding: 1px 6px; border-radius: 5px; background: var(--os-bg-subtle);
  color: var(--os-text-2); font-size: 11px; font-variant-numeric: tabular-nums;
}
</style>
