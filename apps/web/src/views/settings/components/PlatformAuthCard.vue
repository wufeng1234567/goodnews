<script setup lang="ts">
import { onMounted, reactive } from 'vue'
import { usePlatformCreds } from '../composables/usePlatformCreds'
import XAccountManager from './XAccountManager.vue'
import type { PlatformName } from '@/api/resources'

const {
  items,
  loading,
  busy,
  resuming,
  error,
  message,
  login,
  loginBusy,
  load,
  save,
  remove,
  startLogin,
  resumeLogin,
  cancelLogin
} = usePlatformCreds()

const platforms: Array<{ id: PlatformName; label: string; note: string }> = [
  {
    id: 'bilibili',
    label: 'Bilibili',
    note: '打开本机浏览器扫码或密码登录，成功后自动加密保存 Cookie'
  },
  {
    id: 'douyin',
    label: '抖音',
    note: '浏览器登录后自动捕获 sessionid；一级评论匿名可用，楼中楼需要登录态'
  },
  {
    id: 'xiaohongshu',
    label: '小红书',
    note: '确认非游客账号登录后保存；Web API 仍需页面签名，当前采集未启用'
  },
  {
    id: 'taobao',
    label: '淘宝 / 天猫',
    note: '建议绑定非主力小号配合低频预算采商品热评/追评，遇风控即停冷却'
  },
  {
    id: 'jd',
    label: '京东',
    note: '建议绑定非主力小号配合低频预算采商品热评/追评，遇风控即停冷却'
  }
]

const HUMAN_REASON_LABEL: Record<string, string> = {
  CAPTCHA: '人机验证',
  X_USERNAME_OR_PHONE: '账号安全核验',
  EMAIL_OTP: '邮箱验证码',
  HARDWARE_KEY: '硬件密钥/通行密钥',
  MANUAL_LOGIN_REQUIRED: '需要手动登录'
}

const drafts = reactive<
  Record<PlatformName, { cookie: string; xsecToken: string; authToken: string; ct0: string }>
>({
  bilibili: { cookie: '', xsecToken: '', authToken: '', ct0: '' },
  douyin: { cookie: '', xsecToken: '', authToken: '', ct0: '' },
  xiaohongshu: { cookie: '', xsecToken: '', authToken: '', ct0: '' },
  taobao: { cookie: '', xsecToken: '', authToken: '', ct0: '' },
  jd: { cookie: '', xsecToken: '', authToken: '', ct0: '' },
  x: { cookie: '', xsecToken: '', authToken: '', ct0: '' }
})

function statusOf(platform: PlatformName) {
  return items.value.find((item) => item.platform === platform)
}

function isPending(platform: PlatformName): boolean {
  return login.value?.platform === platform && login.value.status === 'pending'
}

function isNeedsHuman(platform: PlatformName): boolean {
  return login.value?.platform === platform && login.value.status === 'needs_human'
}

function isActiveLogin(platform: PlatformName): boolean {
  return isPending(platform) || isNeedsHuman(platform)
}

function isStarting(platform: PlatformName): boolean {
  return loginBusy.value === platform
}

async function submit(platform: PlatformName) {
  const draft = drafts[platform]
  let cookie = draft.cookie.trim()

  if (platform === 'x' && !cookie && (draft.authToken.trim() || draft.ct0.trim())) {
    if (!draft.authToken.trim() || !draft.ct0.trim()) {
      error.value = '请同时填写 auth_token 与 ct0，或直接粘贴完整 Cookie'
      return
    }
    cookie = `auth_token=${draft.authToken.trim()}; ct0=${draft.ct0.trim()}`
  }

  const ok = await save(platform, cookie, draft.xsecToken)
  if (!ok) return
  draft.cookie = ''
  draft.xsecToken = ''
  draft.authToken = ''
  draft.ct0 = ''
}

onMounted(load)
</script>

<template>
  <section class="platform-auth">
    <header class="platform-auth__head">
      <h2>平台登录态</h2>
      <p>
        点击“浏览器登录”在本机打开 Chrome/Edge 完成登录，Cookie 加密保存于本机 SQLite，接口仅返回掩码。
      </p>
    </header>

    <p v-if="error" class="platform-auth__error">{{ error }}</p>
    <p v-if="message" class="platform-auth__ok">{{ message }}</p>
    <p v-if="loading" class="platform-auth__hint">读取中…</p>

    <XAccountManager />

    <article v-for="platform in platforms" :key="platform.id" class="platform-card">
      <header class="platform-card__head">
        <div>
          <strong>{{ platform.label }}</strong>
          <p>{{ platform.note }}</p>
        </div>
        <span class="platform-card__badge" :class="{ 'is-on': statusOf(platform.id)?.hasCookie }">
          {{
            statusOf(platform.id)?.hasCookie
              ? `已保存 · ${statusOf(platform.id)?.cookieMasked}`
              : '未登录'
          }}
        </span>
      </header>

      <div class="platform-card__actions">
        <button
          type="button"
          class="platform-card__btn"
          :disabled="isStarting(platform.id) || isActiveLogin(platform.id)"
          @click="startLogin(platform.id)"
        >
          {{ isStarting(platform.id) ? '启动浏览器…' : '浏览器登录' }}
        </button>
        <button
          v-if="isNeedsHuman(platform.id)"
          type="button"
          class="platform-card__btn platform-card__btn--warn"
          :disabled="resuming"
          @click="resumeLogin"
        >
          {{ resuming ? '校验中…' : '我已完成验证' }}
        </button>
        <button
          v-if="isActiveLogin(platform.id)"
          type="button"
          class="platform-card__btn platform-card__btn--ghost"
          @click="cancelLogin"
        >
          取消登录
        </button>
        <button
          v-if="statusOf(platform.id)?.hasCookie"
          type="button"
          class="platform-card__btn platform-card__btn--ghost"
          :disabled="busy === platform.id || isActiveLogin(platform.id)"
          @click="remove(platform.id)"
        >
          清除
        </button>
      </div>

      <p v-if="isPending(platform.id)" class="platform-card__login">
        <span class="platform-card__dot" aria-hidden="true" />
        {{ login?.message }}
      </p>

      <div v-if="isNeedsHuman(platform.id)" class="platform-card__human" role="status">
        <strong>
          {{
            (login?.humanReason && HUMAN_REASON_LABEL[login.humanReason]) || '需要人工接管'
          }}
        </strong>
        <span>{{ login?.message }}</span>
      </div>

      <details class="platform-card__details">
        <summary>手动粘贴 Cookie</summary>
        <div class="platform-card__form">
          <template v-if="platform.id === 'x'">
            <div class="platform-card__x-grid">
              <label>
                <span>auth_token</span>
                <input
                  v-model="drafts.x.authToken"
                  type="password"
                  autocomplete="off"
                  placeholder="粘贴 auth_token 值"
                />
              </label>
              <label>
                <span>ct0</span>
                <input
                  v-model="drafts.x.ct0"
                  type="password"
                  autocomplete="off"
                  placeholder="粘贴 ct0 值"
                />
              </label>
            </div>
          </template>

          <label>
            <span>{{ platform.id === 'x' ? '或粘贴完整 Cookie 头' : 'Cookie' }}</span>
            <textarea
              v-model="drafts[platform.id].cookie"
              rows="2"
              :placeholder="
                statusOf(platform.id)?.hasCookie
                  ? '粘贴新 Cookie 可覆盖（留空表示不修改）'
                  : '粘贴浏览器 Cookie'
              "
            />
          </label>

          <label v-if="platform.id === 'xiaohongshu'">
            <span>xsec_token</span>
            <input
              v-model="drafts[platform.id].xsecToken"
              :placeholder="
                statusOf(platform.id)?.hasXsecToken
                  ? '已保存，留空表示不修改'
                  : '笔记链接中的 xsec_token'
              "
            />
          </label>

          <div class="platform-card__actions">
            <button
              type="button"
              class="platform-card__btn platform-card__btn--ghost"
              :disabled="busy === platform.id"
              @click="submit(platform.id)"
            >
              {{ busy === platform.id ? '保存中…' : '保存登录态' }}
            </button>
          </div>
        </div>
      </details>
    </article>
  </section>
</template>

<style scoped>
.platform-auth {
  margin-top: 24px;
  padding-top: 20px;
  border-top: 1px solid var(--os-border-soft);
}

.platform-auth__head h2 {
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 600;
}

.platform-auth__head p {
  margin: 0 0 14px;
  color: var(--os-text-3);
  font-size: 12.5px;
  line-height: 1.6;
}

.platform-auth__error {
  margin: 0 0 10px;
  color: var(--os-danger);
  font-size: 13px;
}

.platform-auth__ok {
  margin: 0 0 10px;
  color: var(--os-success);
  font-size: 13px;
}

.platform-auth__hint {
  margin: 0 0 10px;
  color: var(--os-text-4);
  font-size: 12.5px;
}

.platform-card {
  margin-bottom: 12px;
  padding: 14px 16px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius);
  background: var(--gn-card);
}

.platform-card__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.platform-card__head strong {
  font-size: 14px;
}

.platform-card__head p {
  margin: 2px 0 0;
  color: var(--os-text-3);
  font-size: 12px;
  line-height: 1.5;
}

.platform-card__badge {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--os-bg-subtle);
  color: var(--os-text-3);
  font-size: 11px;
  white-space: nowrap;
}

.platform-card__badge.is-on {
  background: var(--gn-accent-soft);
  color: var(--os-primary);
}

.platform-card__login {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 10px 0 0;
  padding: 8px 10px;
  border-radius: var(--os-radius-sm);
  background: var(--os-bg-subtle);
  color: var(--os-text-2);
  font-size: 12.5px;
}

.platform-card__human {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 10px 0 0;
  padding: 9px 11px;
  border: 1px solid color-mix(in srgb, var(--os-warn) 40%, transparent);
  border-radius: var(--os-radius-sm);
  background: var(--dsw-static-amber-100);
  color: var(--os-text);
  font-size: 12.5px;
  line-height: 1.5;
}

.platform-card__human strong {
  color: var(--os-warn);
}

.platform-card__dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--os-primary);
  animation: platform-card-pulse 1.4s ease-in-out infinite;
}

@keyframes platform-card-pulse {
  0%,
  100% {
    opacity: 0.35;
  }
  50% {
    opacity: 1;
  }
}

.platform-card__details {
  margin-top: 12px;
}

.platform-card__details summary {
  cursor: pointer;
  color: var(--os-text-3);
  font-size: 12px;
  user-select: none;
}

.platform-card__details summary:hover {
  color: var(--os-text-2);
}

.platform-card__form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 10px;
}

.platform-card__x-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.platform-card__form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--os-text-3);
}

.platform-card__form textarea,
.platform-card__form input {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius-sm);
  background: #fffdf8;
  color: var(--os-text);
  font-size: 13px;
  outline: none;
  resize: vertical;
}

.platform-card__form textarea:focus,
.platform-card__form input:focus {
  border-color: var(--dsw-static-neutral-bluish-400);
}

.platform-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.platform-card__btn {
  border: none;
  border-radius: var(--os-radius-sm);
  background: var(--os-primary);
  color: #fff;
  padding: 7px 14px;
  font-size: 12.5px;
  font-weight: 500;
}

.platform-card__btn--warn {
  background: var(--os-warn);
}

.platform-card__btn:disabled {
  opacity: 0.6;
}

.platform-card__btn--ghost {
  background: transparent;
  border: 1px solid var(--os-border);
  color: var(--os-text-2);
}

@media (max-width: 640px) {
  .platform-card__x-grid {
    grid-template-columns: 1fr;
  }
}
</style>
