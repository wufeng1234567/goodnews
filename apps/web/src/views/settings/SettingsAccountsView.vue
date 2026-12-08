<script setup lang="ts">
import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useDelayedLoading } from '@/composables/useDelayedLoading'
import {
  ACCOUNT_PLATFORMS,
  ACCOUNT_PLATFORM_TABS,
  PLATFORM_LABEL_MAP,
  isAccountPoolRouteTab,
  useUnifiedAccounts,
  type AccountPoolPlatform,
  type AccountPoolRouteTab
} from '@/composables/useUnifiedAccounts'
import type { PlatformAccountRole } from '@/api/platform-accounts'
import AccountPoolCard from './components/AccountPoolCard.vue'

const route = useRoute()
const router = useRouter()

const {
  accounts,
  byPlatform,
  summary,
  scheduler,
  savingScheduler,
  loading,
  busyAccountId,
  verifyingId,
  verifyingAll,
  error,
  notice,
  getActiveLogin,
  load,
  addAccount,
  updateMeta,
  startLogin,
  resumeLogin,
  cancelLogin,
  saveCookie,
  clearCookie,
  saveAutoAuth,
  clearAutoAuth,
  verify,
  verifyAll,
  resetHealth,
  remove,
  saveScheduler
} = useUnifiedAccounts()

const activeTab = computed<AccountPoolRouteTab>(() => {
  const param = route.params.platform
  return isAccountPoolRouteTab(param) ? param : 'all'
})

const showAddForm = ref(false)
const showSkeleton = useDelayedLoading(loading, 180)
const toast = ref('')

const addDraft = reactive<{
  platform: AccountPoolPlatform
  label: string
  role: PlatformAccountRole
  email: string
  cookie: string
}>({
  platform: 'jd',
  label: '',
  role: 'worker',
  email: '',
  cookie: ''
})

watch(
  () => [route.name, route.params.platform] as const,
  ([name, plat]) => {
    if (name !== 'settings-accounts') return
    if (!isAccountPoolRouteTab(plat)) {
      void router.replace('/settings/accounts/all')
      return
    }
    if (plat !== 'all') {
      addDraft.platform = plat
    }
  },
  { immediate: true }
)

const visibleAccounts = computed(() =>
  activeTab.value === 'all'
    ? accounts.value
    : accounts.value.filter((a) => a.platform === activeTab.value)
)

const activeCounts = computed(() =>
  activeTab.value === 'all' ? summary.value : byPlatform.value[activeTab.value]
)

const headerTitle = computed(() =>
  activeTab.value === 'all'
    ? '多平台账号池'
    : `${PLATFORM_LABEL_MAP[activeTab.value]} · 账号管理`
)

function tabCountText(id: AccountPoolRouteTab): string {
  if (id === 'all') return `${summary.value.ready}/${summary.value.total}`
  const b = byPlatform.value[id]
  return `${b.ready}/${b.total}`
}

function selectTab(id: AccountPoolRouteTab) {
  if (id !== activeTab.value) {
    void router.push(`/settings/accounts/${id}`)
  }
}

function showToast(text: string) {
  toast.value = text
  window.setTimeout(() => {
    if (toast.value === text) toast.value = ''
  }, 1800)
}

async function copyIdentity(text: string, hint: string) {
  try {
    await navigator.clipboard.writeText(text)
    showToast(hint)
  } catch {
    showToast('复制失败')
  }
}

async function submitAddAccount(andLogin: boolean) {
  const created = await addAccount({
    platform: addDraft.platform,
    label: addDraft.label.trim() || undefined,
    role: addDraft.role,
    email: addDraft.platform === 'x' ? addDraft.email.trim() || undefined : undefined,
    cookie: addDraft.cookie.trim() || undefined
  })
  if (!created) return
  addDraft.label = ''
  addDraft.email = ''
  addDraft.cookie = ''
  showAddForm.value = false
  if (activeTab.value !== 'all' && activeTab.value !== created.platform) {
    void router.push(`/settings/accounts/${created.platform}`)
  }
  if (andLogin && !created.hasCookie) {
    await startLogin(created.platform, created.id)
  }
}

onMounted(() => {
  void load()
})

onActivated(() => {
  void load()
})
</script>

<template>
  <article class="ap-wrap">
    <header class="ap-head">
      <div>
        <strong>{{ headerTitle }}</strong>
        <p>所有平台账号 Cookie 均在本机加密保存并隔离登录目录，明牌展示真实昵称、UID 与健康状态。</p>
      </div>
      <div class="ap-head__right">
        <span class="ap-summary">
          可用 {{ activeCounts.ready }}/{{ activeCounts.total }}
          <template v-if="activeCounts.cooldown > 0"> · 冷却 {{ activeCounts.cooldown }}</template>
          <template v-if="activeCounts.expired > 0"> · 失效 {{ activeCounts.expired }}</template>
          <template v-if="activeCounts.suspended > 0"> · 冻结 {{ activeCounts.suspended }}</template>
        </span>
        <button
          type="button"
          class="ap-btn"
          :disabled="verifyingAll || visibleAccounts.every((a) => !a.hasCookie)"
          title="逐个探测当前列表账号登录状态并同步身份信息"
          @click="verifyAll(activeTab)"
        >
          {{ verifyingAll ? '校验中…' : '一键校验' }}
        </button>
        <button type="button" class="ap-btn ap-btn--primary" @click="showAddForm = !showAddForm">
          {{ showAddForm ? '收起' : '+ 新增账号' }}
        </button>
      </div>
    </header>

    <div class="ap-tabs" role="tablist" aria-label="按平台切换账号池">
      <button
        v-for="tab in ACCOUNT_PLATFORM_TABS"
        :key="tab.id"
        type="button"
        role="tab"
        class="ap-tab"
        :class="{ 'is-active': activeTab === tab.id }"
        :aria-selected="activeTab === tab.id"
        @click="selectTab(tab.id)"
      >
        <span>{{ tab.label }}</span>
        <span class="ap-tab__n">{{ tabCountText(tab.id) }}</span>
      </button>
    </div>

    <div v-if="activeTab === 'x'" class="ap-sched">
      <label class="ap-sched__item" title="同机共用代理 IP，建议保持 1~2 防连坐限流">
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

      <label class="ap-sched__item" title="429 限流后初始退避时间，连续限流将指数翻倍">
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

      <label class="ap-sched__check" title="关闭后公开抓取严格只用采集号，保护主号不触发搜索风控">
        <input
          type="checkbox"
          :checked="scheduler.allowMainFallback"
          :disabled="savingScheduler"
          @change="saveScheduler({ allowMainFallback: ($event.target as HTMLInputElement).checked })"
        />
        <span>采集号不可用时允许主号兜底</span>
      </label>
    </div>

    <div v-if="showAddForm" class="ap-add">
      <select v-model="addDraft.platform" aria-label="选择平台">
        <option v-for="plat in ACCOUNT_PLATFORMS" :key="plat.id" :value="plat.id">
          {{ plat.label }}
        </option>
      </select>
      <input v-model="addDraft.label" type="text" placeholder="备注名（可选，如 京东测试号）" />
      <select v-model="addDraft.role" aria-label="账号用途">
        <option value="worker">采集号 · 测试与公开采集</option>
        <option value="main">主号 · 个人账号</option>
      </select>
      <input
        v-if="addDraft.platform === 'x'"
        v-model="addDraft.email"
        type="email"
        placeholder="绑定邮箱（可选）"
      />
      <input v-model="addDraft.cookie" type="password" placeholder="可选：直接粘贴 Cookie" />
      <button
        type="button"
        class="ap-btn ap-btn--primary"
        :disabled="busyAccountId === '__create__'"
        title="创建账号并立即打开浏览器完成登录"
        @click="submitAddAccount(true)"
      >
        创建并登录
      </button>
      <button
        type="button"
        class="ap-btn"
        :disabled="busyAccountId === '__create__'"
        @click="submitAddAccount(false)"
      >
        仅创建
      </button>
    </div>

    <p v-if="error" class="ap-err">{{ error }}</p>
    <p v-if="notice" class="ap-ok">{{ notice }}</p>

    <ul v-if="showSkeleton && accounts.length === 0" class="ap-skeletons" aria-busy="true">
      <li v-for="n in 2" :key="n" class="ap-sk-card" />
    </ul>

    <div v-else-if="visibleAccounts.length === 0 && !loading" class="ap-empty">
      当前暂无{{ activeTab === 'all' ? '平台' : PLATFORM_LABEL_MAP[activeTab] }}账号，点击右上角「+ 新增账号」即可登录并记录信息。
    </div>

    <ul v-else class="ap-list">
      <AccountPoolCard
        v-for="acc in visibleAccounts"
        :key="`${acc.platform}:${acc.id}`"
        :acc="acc"
        :show-platform-badge="activeTab === 'all'"
        :active-login="getActiveLogin(acc.platform, acc.id)"
        :busy="busyAccountId === acc.id"
        :verifying="verifyingId === acc.id"
        :verifying-all="verifyingAll"
        @login="startLogin(acc.platform, acc.id)"
        @resume-login="resumeLogin(acc.platform, acc.id)"
        @cancel-login="cancelLogin(acc.platform, acc.id)"
        @verify="verify(acc.platform, acc.id)"
        @reset-health="resetHealth(acc.platform, acc.id)"
        @update-meta="(patch) => updateMeta(acc.platform, acc.id, patch)"
        @save-cookie="(payload) => saveCookie(acc.platform, acc.id, payload)"
        @clear-cookie="clearCookie(acc.platform, acc.id)"
        @save-auto-auth="(input) => saveAutoAuth(acc.id, input)"
        @clear-auto-auth="clearAutoAuth(acc.id)"
        @remove="remove(acc.platform, acc.id)"
        @copy="copyIdentity"
      />
    </ul>

    <Teleport to="body">
      <p v-if="toast" class="ap-toast" role="status">{{ toast }}</p>
    </Teleport>
  </article>
</template>

<style scoped src="./components/account-pool.css"></style>
