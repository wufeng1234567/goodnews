<script setup lang="ts">
import { onMounted, provide, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useSourceReader } from '@/composables/useSourceReader'
import DailyBriefBar from '../collect/components/DailyBriefBar.vue'
import GlobalHotAuthPopover from '../collect/components/GlobalHotAuthPopover.vue'
import KeywordSearchPanel from '../collect/components/KeywordSearchPanel.vue'
import UnifiedFeedPanel from '../collect/components/UnifiedFeedPanel.vue'
import { SHARED_X_AUTH_KEY, useSharedXAuth } from '../collect/composables/useSharedXAuth'

const SEARCH_TAB_KEY = 'goodnews:search:tab:v1'
const COLLECT_FEED_REGION_KEY = 'goodnews:collect:feed-region:v1'

type SearchTab = 'search' | 'feed'
type FeedRegion = 'overseas' | 'domestic'

const HUMAN_REASON_LABEL: Record<string, string> = {
  CAPTCHA: '人机验证',
  X_USERNAME_OR_PHONE: '账号安全核验',
  EMAIL_OTP: '邮箱验证码',
  HARDWARE_KEY: '安全密钥',
  MANUAL_LOGIN_REQUIRED: '需要手动登录'
}

function mapTabValue(raw: unknown): { tab?: SearchTab; region?: FeedRegion } {
  if (raw === 'search') return { tab: 'search' }
  if (raw === 'feed') return { tab: 'feed' }
  if (raw === 'global') return { tab: 'feed', region: 'overseas' }
  if (raw === 'sources') return { tab: 'feed', region: 'domestic' }
  return {}
}

function readSavedTab(): { tab: SearchTab; region?: FeedRegion } {
  try {
    const mapped = mapTabValue(localStorage.getItem(SEARCH_TAB_KEY))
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
const queryMapped = mapTabValue(route.query.tab)
const savedTabInfo = readSavedTab()

const tab = ref<SearchTab>(queryMapped.tab ?? savedTabInfo.tab)
const feedRegion = ref<FeedRegion>(queryMapped.region ?? readSavedRegion(savedTabInfo.region))

watch(tab, (val) => {
  try {
    localStorage.setItem(SEARCH_TAB_KEY, val)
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
    const mapped = mapTabValue(val)
    if (mapped.tab) tab.value = mapped.tab
    if (mapped.region) feedRegion.value = mapped.region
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
  <section class="search-page">
    <header class="search-page__head">
      <nav class="search-page__tabs" role="tablist" aria-label="信息搜索模块">
        <button
          type="button"
          class="search-page__tab"
          :class="{ 'is-active': tab === 'search' }"
          @click="tab = 'search'"
        >
          全网搜
        </button>
        <button
          type="button"
          class="search-page__tab"
          :class="{ 'is-active': tab === 'feed' }"
          @click="tab = 'feed'"
        >
          热点订阅
        </button>
      </nav>

      <div class="search-page__status">
        <button
          type="button"
          class="search-page__reader-btn"
          :class="{ 'is-active': readerOpen }"
          title="粘贴任意链接直读正文与社区回复"
          @click="void openReader()"
        >
          直读链接
        </button>

        <span
          class="search-page__proxy"
          :class="{ 'is-on': proxy.enabled }"
          :title="proxy.enabled ? `已启用代理 ${proxy.serverMasked ?? ''}` : '未检测到系统代理，当前直连'"
        >
          <span class="search-page__proxy-dot" aria-hidden="true" />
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

    <div v-if="isLoginActive()" class="search-page__login-bar" role="status">
      <div class="search-page__login-info">
        <span
          class="search-page__login-dot"
          :class="{ 'is-warn': xLogin?.status === 'needs_human' }"
          aria-hidden="true"
        />
        <strong v-if="xLogin?.status === 'needs_human'">
          {{ (xLogin.humanReason && HUMAN_REASON_LABEL[xLogin.humanReason]) || '需要人工验证' }}
        </strong>
        <span>{{ xLogin?.message }}</span>
      </div>

      <div class="search-page__login-actions">
        <button
          v-if="xLogin?.status === 'needs_human'"
          type="button"
          class="search-page__btn search-page__btn--primary"
          :disabled="xResuming"
          @click="resumeXLogin"
        >
          {{ xResuming ? '校验中…' : '我已完成验证' }}
        </button>
        <button type="button" class="search-page__btn" @click="cancelXLogin">取消</button>
      </div>
    </div>

    <DailyBriefBar />

    <KeepAlive>
      <KeywordSearchPanel v-if="tab === 'search'" />
      <UnifiedFeedPanel v-else v-model:region="feedRegion" />
    </KeepAlive>
  </section>
</template>

<style scoped>
.search-page {
  height: 100%;
  overflow-y: auto;
  padding: 10px 20px 40px;
  max-width: 1000px;
  margin: 0 auto;
  container-type: inline-size;
}
.search-page::-webkit-scrollbar { width: 4px; }
.search-page::-webkit-scrollbar-track { background: transparent; }
.search-page::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.search-page:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.15); }
.search-page::-webkit-scrollbar-thumb:hover { background: rgba(22, 29, 41, 0.28); }
.search-page__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--os-border-soft);
}
.search-page__tabs { display: flex; align-items: center; gap: 20px; }
.search-page__tab {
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
.search-page__tab:hover { color: var(--os-text); }
.search-page__tab.is-active { color: var(--os-text); font-weight: 600; }
.search-page__tab.is-active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: var(--os-primary);
}
.search-page__status { display: flex; align-items: center; gap: 10px; padding-bottom: 4px; }
.search-page__reader-btn {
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
.search-page__reader-btn:hover { border-color: var(--os-primary); color: var(--os-primary); }
.search-page__reader-btn.is-active {
  border-color: var(--os-primary);
  background: var(--gn-accent-soft);
  color: var(--os-primary);
  font-weight: 500;
}
.search-page__proxy {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--os-text-3);
  white-space: nowrap;
}
.search-page__proxy-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--os-text-4); }
.search-page__proxy.is-on .search-page__proxy-dot { background: var(--os-success); }
.search-page__login-bar {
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
.search-page__login-info { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }
.search-page__login-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--os-primary); flex: none; }
.search-page__login-dot.is-warn { background: var(--os-warn); }
.search-page__login-actions { display: flex; align-items: center; gap: 6px; }
.search-page__btn {
  height: 28px;
  padding: 0 11px;
  border: 1px solid var(--os-border);
  border-radius: 7px;
  background: var(--gn-card);
  color: var(--os-text-2);
  font-size: 12px;
  cursor: pointer;
}
.search-page__btn--primary {
  border-color: transparent;
  background: var(--os-primary);
  color: #fff;
  font-weight: 500;
}
.search-page__btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
