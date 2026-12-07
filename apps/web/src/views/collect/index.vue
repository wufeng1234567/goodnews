<script setup lang="ts">
import { onMounted, provide, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useSourceReader } from '@/composables/useSourceReader'
import DailyBriefBar from './components/DailyBriefBar.vue'
import GlobalHotAuthPopover from './components/GlobalHotAuthPopover.vue'
import KeywordSearchPanel from './components/KeywordSearchPanel.vue'
import UnifiedFeedPanel from './components/UnifiedFeedPanel.vue'
import XBloggerPanel from './components/XBloggerPanel.vue'
import { SHARED_X_AUTH_KEY, useSharedXAuth } from './composables/useSharedXAuth'

const COLLECT_TAB_KEY = 'goodnews:collect:tab:v1'
const COLLECT_FEED_REGION_KEY = 'goodnews:collect:feed-region:v1'

type CollectTab = 'search' | 'feed' | 'bloggers'
type FeedRegion = 'overseas' | 'domestic'

const HUMAN_REASON_LABEL: Record<string, string> = {
  CAPTCHA: '人机验证',
  X_USERNAME_OR_PHONE: '账号安全核验',
  EMAIL_OTP: '邮箱验证码',
  HARDWARE_KEY: '安全密钥',
  MANUAL_LOGIN_REQUIRED: '需要手动登录'
}

function mapLegacyValue(raw: unknown): {
  tab?: CollectTab
  region?: FeedRegion
  linkHint?: boolean
} {
  if (raw === 'search') return { tab: 'search' }
  if (raw === 'link') return { tab: 'search', linkHint: true }
  if (raw === 'feed') return { tab: 'feed' }
  if (raw === 'global') return { tab: 'feed', region: 'overseas' }
  if (raw === 'sources') return { tab: 'feed', region: 'domestic' }
  if (raw === 'bloggers') return { tab: 'bloggers' }
  return {}
}

function readSavedTab(): { tab: CollectTab; region?: FeedRegion } {
  try {
    const mapped = mapLegacyValue(localStorage.getItem(COLLECT_TAB_KEY))
    return {
      tab: mapped.tab ?? 'search',
      ...(mapped.region ? { region: mapped.region } : {})
    }
  } catch {
    return { tab: 'search' }
  }
}

function readSavedRegion(fallback?: FeedRegion): FeedRegion {
  if (fallback) return fallback
  try {
    const raw = localStorage.getItem(COLLECT_FEED_REGION_KEY)
    return raw === 'domestic' ? 'domestic' : 'overseas'
  } catch {
    return 'overseas'
  }
}

const route = useRoute()
const queryMapped = mapLegacyValue(route.query.tab)
const savedTabInfo = readSavedTab()

const tab = ref<CollectTab>(queryMapped.tab ?? savedTabInfo.tab)
const feedRegion = ref<FeedRegion>(queryMapped.region ?? readSavedRegion(savedTabInfo.region))
const preferLinkHint = ref<boolean>(Boolean(queryMapped.linkHint))

watch(tab, (val) => {
  try {
    localStorage.setItem(COLLECT_TAB_KEY, val)
  } catch {
    // 忽略无痕模式写入受限
  }
})

watch(feedRegion, (val) => {
  try {
    localStorage.setItem(COLLECT_FEED_REGION_KEY, val)
  } catch {
    // 忽略无痕模式写入受限
  }
})

watch(
  () => route.query.tab,
  (val) => {
    const mapped = mapLegacyValue(val)
    if (mapped.tab) tab.value = mapped.tab
    if (mapped.region) feedRegion.value = mapped.region
    if (mapped.linkHint) preferLinkHint.value = true
  }
)

const sharedAuth = useSharedXAuth()
provide(SHARED_X_AUTH_KEY, sharedAuth)
const { isOpen: readerOpen, openReader } = useSourceReader()

const {
  proxy,
  xAuth,
  xLogin,
  xLoginBusy,
  xResuming,
  xAuthBusy,
  xAuthError,
  xAuthNotice,
  refreshAuthMeta,
  startXLogin,
  resumeXLogin,
  cancelXLogin,
  saveXCookie,
  logoutX,
  saveXAutoAuth,
  clearXAutoAuth
} = sharedAuth

function isLoginActive(): boolean {
  return xLogin.value?.status === 'pending' || xLogin.value?.status === 'needs_human'
}

onMounted(() => {
  void refreshAuthMeta(false)
})
</script>

<template>
  <section class="collect">
    <header class="collect__head">
      <nav class="collect__tabs" role="tablist" aria-label="信息采集模块">
        <button
          type="button"
          class="collect__tab"
          :class="{ 'is-active': tab === 'search' }"
          @click="tab = 'search'"
        >
          全网搜
        </button>
        <button
          type="button"
          class="collect__tab"
          :class="{ 'is-active': tab === 'feed' }"
          @click="tab = 'feed'"
        >
          热点订阅
        </button>
        <button
          type="button"
          class="collect__tab"
          :class="{ 'is-active': tab === 'bloggers' }"
          @click="tab = 'bloggers'"
        >
          关注博主
        </button>
      </nav>

      <div class="collect__status">
        <button
          type="button"
          class="collect__reader-btn"
          :class="{ 'is-active': readerOpen }"
          title="粘贴任意链接直读正文与社区回复"
          @click="void openReader()"
        >
          直读链接
        </button>

        <span
          class="collect__proxy"
          :class="{ 'is-on': proxy.enabled }"
          :title="proxy.enabled ? `已启用代理 ${proxy.serverMasked ?? ''}` : '未检测到系统代理，当前直连'"
        >
          <span class="collect__proxy-dot" aria-hidden="true" />
          {{ proxy.enabled ? '代理已通' : '直连' }}
        </span>

        <GlobalHotAuthPopover
          align="right"
          :x-auth="xAuth"
          :x-login="xLogin"
          :login-busy="xLoginBusy"
          :busy="xAuthBusy"
          :error="xAuthError"
          :notice="xAuthNotice"
          @start-login="startXLogin"
          @save-cookie="saveXCookie"
          @save-auto-auth="saveXAutoAuth"
          @clear-auto-auth="clearXAutoAuth"
          @logout="logoutX"
          @refresh-auth="refreshAuthMeta(true)"
        />
      </div>
    </header>

    <div v-if="isLoginActive()" class="collect__login-bar" role="status">
      <div class="collect__login-info">
        <span
          class="collect__login-dot"
          :class="{ 'is-warn': xLogin?.status === 'needs_human' }"
          aria-hidden="true"
        />
        <strong v-if="xLogin?.status === 'needs_human'">
          {{ (xLogin.humanReason && HUMAN_REASON_LABEL[xLogin.humanReason]) || '需要人工验证' }}
        </strong>
        <span>{{ xLogin?.message }}</span>
      </div>

      <div class="collect__login-actions">
        <button
          v-if="xLogin?.status === 'needs_human'"
          type="button"
          class="collect__btn collect__btn--primary"
          :disabled="xResuming"
          @click="resumeXLogin"
        >
          {{ xResuming ? '校验中…' : '我已完成验证' }}
        </button>
        <button type="button" class="collect__btn" @click="cancelXLogin">取消</button>
      </div>
    </div>

    <DailyBriefBar />

    <KeepAlive>
      <KeywordSearchPanel v-if="tab === 'search'" :focus-link-hint="preferLinkHint" />
      <UnifiedFeedPanel v-else-if="tab === 'feed'" v-model:region="feedRegion" />
      <XBloggerPanel v-else />
    </KeepAlive>
  </section>
</template>

<style scoped>
.collect {
  height: 100%;
  overflow-y: auto;
  padding: 10px 20px 40px;
  max-width: 1000px;
  margin: 0 auto;
  container-type: inline-size;
}
.collect::-webkit-scrollbar { width: 4px; }
.collect::-webkit-scrollbar-track { background: transparent; }
.collect::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.collect:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.15); }
.collect::-webkit-scrollbar-thumb:hover { background: rgba(22, 29, 41, 0.28); }

.collect__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--os-border-soft);
}

.collect__tabs {
  display: flex;
  align-items: center;
  gap: 20px;
}

.collect__tab {
  position: relative;
  height: 40px;
  padding: 0 2px;
  border: none;
  background: transparent;
  color: var(--os-text-3);
  font-family: inherit;
  font-size: 13.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.collect__tab:hover {
  color: var(--os-text);
}

.collect__tab.is-active {
  color: var(--os-text);
  font-weight: 600;
}

.collect__tab.is-active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: var(--os-primary);
}

.collect__status {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 4px;
}

.collect__reader-btn {
  display: inline-flex;
  align-items: center;
  height: 30px;
  padding: 0 11px;
  border: 1px solid var(--os-border);
  border-radius: 8px;
  background: var(--gn-card);
  color: var(--os-text-2);
  font-size: 12.5px;
  cursor: pointer;
  white-space: nowrap;
}

.collect__reader-btn:hover {
  border-color: var(--os-primary);
  color: var(--os-primary);
}

.collect__reader-btn.is-active {
  border-color: var(--os-primary);
  background: var(--gn-accent-soft);
  color: var(--os-primary);
  font-weight: 500;
}

.collect__proxy {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--os-text-3);
  white-space: nowrap;
}

.collect__proxy-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--os-text-4);
}

.collect__proxy.is-on .collect__proxy-dot {
  background: var(--os-success);
}

.collect__login-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
  padding: 8px 12px;
  border-radius: 9px;
  background: var(--os-bg-subtle);
  font-size: 12.5px;
  color: var(--os-text-2);
}

.collect__login-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.collect__login-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--os-primary);
  flex: none;
}

.collect__login-dot.is-warn {
  background: var(--os-warn);
}

.collect__login-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.collect__btn {
  height: 28px;
  padding: 0 11px;
  border: 1px solid var(--os-border);
  border-radius: 7px;
  background: var(--gn-card);
  color: var(--os-text-2);
  font-size: 12px;
  cursor: pointer;
}

.collect__btn--primary {
  border-color: transparent;
  background: var(--os-primary);
  color: #fff;
  font-weight: 500;
}

.collect__btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
