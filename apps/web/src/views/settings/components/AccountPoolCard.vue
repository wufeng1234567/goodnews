<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { PlatformAutoAuthInput } from '@/api/global-hot'
import type { PlatformAccountRole } from '@/api/platform-accounts'
import type { PlatformLoginView } from '@/api/resources'
import {
  PLATFORM_SHORT_LABEL_MAP,
  avatarInitial,
  cooldownRemainText,
  formatShortTime,
  formatUnifiedHealthLabel,
  type UnifiedAccountItem
} from '@/composables/useUnifiedAccounts'
import XAutoAuthForm from './XAutoAuthForm.vue'

const props = defineProps<{
  acc: UnifiedAccountItem
  showPlatformBadge: boolean
  activeLogin: PlatformLoginView | null
  busy: boolean
  verifying: boolean
  verifyingAll: boolean
}>()

const emit = defineEmits<{
  (event: 'login'): void
  (event: 'resume-login'): void
  (event: 'cancel-login'): void
  (event: 'verify'): void
  (event: 'reset-health'): void
  (
    event: 'update-meta',
    patch: { label?: string; role?: PlatformAccountRole; email?: string | null; enabled?: boolean; isDefault?: boolean }
  ): void
  (event: 'save-cookie', payload: { cookie: string; authToken?: string; ct0?: string; xsecToken?: string }): void
  (event: 'clear-cookie'): void
  (event: 'save-auto-auth', input: PlatformAutoAuthInput): void
  (event: 'clear-auto-auth'): void
  (event: 'remove'): void
  (event: 'copy', text: string, hint: string): void
}>()

const brokenAvatar = ref(false)
const editingLabel = ref<string | null>(null)
const editingEmail = ref<string | null>(null)
const cookieDraft = reactive({
  cookie: '',
  authToken: '',
  ct0: '',
  xsecToken: ''
})

watch(
  () => props.acc.avatarUrl,
  () => {
    brokenAvatar.value = false
  }
)

const isLoginRunning = computed(
  () => props.activeLogin?.status === 'pending' || props.activeLogin?.status === 'needs_human'
)

const healthText = computed(() => formatUnifiedHealthLabel(props.acc, false))

function startRename() {
  editingLabel.value = props.acc.label
}

function commitRename() {
  const val = editingLabel.value?.trim()
  editingLabel.value = null
  if (!val || val === props.acc.label) return
  emit('update-meta', { label: val })
}

function startEmailEdit() {
  editingEmail.value = props.acc.email ?? ''
}

function cancelEmailEdit() {
  editingEmail.value = null
}

function commitEmail() {
  if (editingEmail.value === null) return
  const val = editingEmail.value.trim()
  editingEmail.value = null
  if ((val || null) === (props.acc.email ?? null)) return
  emit('update-meta', { email: val || null })
}

function submitCookie() {
  emit('save-cookie', {
    cookie: cookieDraft.cookie,
    authToken: cookieDraft.authToken,
    ct0: cookieDraft.ct0,
    xsecToken: cookieDraft.xsecToken
  })
  cookieDraft.cookie = ''
  cookieDraft.authToken = ''
  cookieDraft.ct0 = ''
  cookieDraft.xsecToken = ''
}
</script>

<template>
  <li class="ap-card" :class="{ 'is-off': !acc.enabled }">
    <div class="ap-card__top">
      <div class="ap-card__id">
        <img
          v-if="acc.avatarUrl && !brokenAvatar"
          :src="acc.avatarUrl"
          :alt="acc.primaryName ?? acc.label"
          class="ap-avatar"
          @error="brokenAvatar = true"
        />
        <span v-else class="ap-avatar ap-avatar--fallback">{{ avatarInitial(acc) }}</span>

        <span v-if="showPlatformBadge" class="ap-plat">
          {{ PLATFORM_SHORT_LABEL_MAP[acc.platform] }}
        </span>

        <span class="ap-role" :class="`is-${acc.role}`">
          {{ acc.role === 'main' ? '主号' : '采集号' }}
        </span>

        <strong v-if="acc.primaryName" class="ap-handle">{{ acc.primaryName }}</strong>
        <span v-else class="ap-handle ap-handle--muted">
          {{ acc.platform === 'x' ? '待识别 @handle' : '待识别昵称' }}
        </span>

        <span v-if="acc.secondaryName" class="ap-name">{{ acc.secondaryName }}</span>

        <button
          v-if="acc.uid"
          type="button"
          class="ap-email-pill"
          title="点击复制账号 UID"
          @click="emit('copy', acc.uid, `已复制 UID：${acc.uid}`)"
        >
          UID: {{ acc.uid }}
        </button>

        <input
          v-if="editingLabel !== null"
          v-model="editingLabel"
          class="ap-rename"
          @keyup.enter="commitRename"
          @blur="commitRename"
        />
        <button
          v-else
          type="button"
          class="ap-label-btn"
          title="点击修改备注名"
          @click="startRename"
        >
          {{ acc.label }}
        </button>

        <span v-if="acc.isDefault" class="ap-default-tag">默认</span>
      </div>

      <div class="ap-card__meta">
        <span class="ap-health" :class="`is-${acc.healthStatus}`">
          {{ healthText }}
          <template v-if="acc.healthStatus === 'cooldown' && acc.cooldownUntil">
            · {{ cooldownRemainText(acc.cooldownUntil) }}
          </template>
        </span>

        <span
          v-if="acc.platform === 'x' && acc.hasCookie && acc.healthStatus !== 'suspended' && acc.searchStatus === 'restricted'"
          class="ap-search-tag is-restricted"
          title="该号 X 搜索接口受限；个人关注与博主主页仍可用"
        >
          搜索受限
        </span>
        <span
          v-else-if="acc.platform === 'x' && acc.hasCookie && acc.searchStatus === 'ok'"
          class="ap-search-tag is-ok"
        >
          搜索可用
        </span>

        <span class="ap-stat">今日 {{ acc.requestsToday }} 次</span>
      </div>
    </div>

    <div class="ap-card__sub">
      <template v-if="acc.platform === 'x'">
        <input
          v-if="editingEmail !== null"
          v-model="editingEmail"
          type="email"
          class="ap-email-input"
          placeholder="输入绑定邮箱，留空清除"
          @keyup.enter="commitEmail"
          @keyup.esc="cancelEmailEdit"
          @blur="commitEmail"
        />
        <template v-else-if="acc.email">
          <button
            type="button"
            class="ap-email-pill"
            title="点击复制绑定邮箱"
            @click="emit('copy', acc.email, '已复制邮箱')"
          >
            {{ acc.email }}
          </button>
          <button type="button" class="ap-sub-btn" title="修改邮箱" @click="startEmailEdit">
            改
          </button>
        </template>
        <template v-else>
          <button type="button" class="ap-sub-btn" @click="startEmailEdit">
            + 填写邮箱
          </button>
        </template>
      </template>

      <span v-for="tag in acc.metaTags" :key="tag" class="ap-meta-chip">{{ tag }}</span>
      <span v-if="acc.cookieKeys.length > 0" class="ap-meta-chip">
        Cookie: {{ acc.cookieKeys.join(', ') }}
      </span>
      <span v-if="acc.profileDirName" class="ap-meta-chip" title="独立浏览器配置目录">
        目录: {{ acc.profileDirName }}
      </span>
      <span v-if="acc.lastLoginAt" class="ap-sub-hint">登录于 {{ formatShortTime(acc.lastLoginAt) }}</span>
      <span v-if="acc.lastCheckedAt" class="ap-sub-hint">校验于 {{ formatShortTime(acc.lastCheckedAt) }}</span>
    </div>

    <p v-if="acc.lastError" class="ap-card__err">{{ acc.lastError }}</p>

    <div v-if="activeLogin && isLoginRunning" class="ap-login-state">
      <span>{{ activeLogin.message }}</span>
      <div class="ap-login-state__btns">
        <button
          v-if="acc.platform === 'x' && activeLogin.status === 'needs_human'"
          type="button"
          class="ap-btn ap-btn--warn"
          @click="emit('resume-login')"
        >
          我已完成验证
        </button>
        <button type="button" class="ap-btn" @click="emit('cancel-login')">取消</button>
      </div>
    </div>

    <div class="ap-card__actions">
      <button
        type="button"
        class="ap-btn ap-btn--primary"
        :disabled="busy || isLoginRunning"
        @click="emit('login')"
      >
        {{ acc.hasCookie ? '浏览器重登' : '浏览器登录' }}
      </button>

      <button
        v-if="acc.hasCookie"
        type="button"
        class="ap-btn"
        :disabled="verifying || verifyingAll || isLoginRunning"
        title="向平台探测当前 Cookie 是否有效并同步真实账号信息"
        @click="emit('verify')"
      >
        {{ verifying ? '校验中…' : '测试校验' }}
      </button>

      <button
        v-if="acc.healthStatus === 'cooldown' || acc.healthStatus === 'expired'"
        type="button"
        class="ap-btn"
        @click="emit('reset-health')"
      >
        恢复可用
      </button>

      <button
        type="button"
        class="ap-btn"
        @click="emit('update-meta', { role: acc.role === 'main' ? 'worker' : 'main' })"
      >
        切为{{ acc.role === 'main' ? '采集号' : '主号' }}
      </button>

      <button
        v-if="!acc.isDefault"
        type="button"
        class="ap-btn"
        @click="emit('update-meta', { isDefault: true })"
      >
        设为默认
      </button>

      <button
        type="button"
        class="ap-btn"
        @click="emit('update-meta', { enabled: !acc.enabled })"
      >
        {{ acc.enabled ? '停用' : '启用' }}
      </button>

      <button
        type="button"
        class="ap-btn ap-btn--danger"
        :disabled="isLoginRunning"
        @click="emit('remove')"
      >
        删除
      </button>
    </div>

    <details class="ap-details">
      <summary>
        {{ acc.platform === 'x' ? '手动粘贴 Cookie / 自动凭据' : '手动粘贴 Cookie / 清除凭据' }}
      </summary>
      <div class="ap-subforms">
        <div class="ap-cookie-form">
          <div v-if="acc.platform === 'x'" class="ap-cookie-grid">
            <input v-model="cookieDraft.authToken" type="password" autocomplete="off" placeholder="auth_token" />
            <input v-model="cookieDraft.ct0" type="password" autocomplete="off" placeholder="ct0" />
          </div>
          <div class="ap-cookie-row">
            <input
              v-model="cookieDraft.cookie"
              type="password"
              autocomplete="off"
              :placeholder="acc.cookieMasked ? `已保存（${acc.cookieMasked}），粘贴新 Cookie 可覆盖` : '粘贴完整 Cookie 头'"
            />
            <input
              v-if="acc.platform === 'xiaohongshu'"
              v-model="cookieDraft.xsecToken"
              type="text"
              autocomplete="off"
              placeholder="xsec_token（可选）"
            />
            <button type="button" class="ap-btn" :disabled="busy" @click="submitCookie">
              保存 Cookie
            </button>
            <button
              v-if="acc.platform !== 'x' && acc.hasCookie"
              type="button"
              class="ap-btn ap-btn--danger"
              :disabled="busy"
              @click="emit('clear-cookie')"
            >
              清除
            </button>
          </div>
        </div>

        <XAutoAuthForm
          v-if="acc.platform === 'x'"
          :has-auto-auth="acc.hasAutoAuth"
          :auto-email-masked="acc.autoEmailMasked"
          :has-auto-pin="acc.hasAutoPin"
          :busy="busy"
          :disabled="isLoginRunning"
          @save="emit('save-auto-auth', $event)"
          @clear="emit('clear-auto-auth')"
        />
      </div>
    </details>
  </li>
</template>

<style scoped src="./account-pool.css"></style>
