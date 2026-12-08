<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { isAccountPoolRouteTab, type AccountPoolRouteTab } from '@/composables/useUnifiedAccounts'

const SETTINGS_ROUTE_KEY = 'goodnews:settings:last-route:v1'
const ACCOUNTS_TAB_KEY = 'goodnews:settings:accounts-tab:v1'

function readSavedAccountsTab(): AccountPoolRouteTab {
  try {
    const val = localStorage.getItem(ACCOUNTS_TAB_KEY)
    return isAccountPoolRouteTab(val) ? val : 'all'
  } catch {
    return 'all'
  }
}

const route = useRoute()
const router = useRouter()
const lastAccountsTab = ref<AccountPoolRouteTab>(readSavedAccountsTab())

watch(
  () => [route.name, route.params.platform] as const,
  ([name, plat]) => {
    try {
      if (name === 'settings-models') {
        localStorage.setItem(SETTINGS_ROUTE_KEY, '/settings/models')
        return
      }
      if (name === 'settings-accounts' && isAccountPoolRouteTab(plat)) {
        lastAccountsTab.value = plat
        localStorage.setItem(ACCOUNTS_TAB_KEY, plat)
        localStorage.setItem(SETTINGS_ROUTE_KEY, `/settings/accounts/${plat}`)
      }
    } catch {
      // 忽略无痕模式或存储受限
    }
  },
  { immediate: true }
)

function goAccounts() {
  void router.push(`/settings/accounts/${lastAccountsTab.value}`)
}

function goModels() {
  void router.push('/settings/models')
}
</script>

<template>
  <section class="settings-shell">
    <header class="settings-shell__head">
      <nav class="settings-shell__tabs" role="tablist" aria-label="设置模块">
        <button
          type="button"
          role="tab"
          class="settings-shell__tab"
          :class="{ 'is-active': route.name === 'settings-accounts' }"
          :aria-selected="route.name === 'settings-accounts'"
          @click="goAccounts"
        >
          账号池与登录
        </button>
        <button
          type="button"
          role="tab"
          class="settings-shell__tab"
          :class="{ 'is-active': route.name === 'settings-models' }"
          :aria-selected="route.name === 'settings-models'"
          @click="goModels"
        >
          模型与检索
        </button>
      </nav>
    </header>

    <div class="settings-shell__body">
      <RouterView />
    </div>
  </section>
</template>

<style scoped>
.settings-shell {
  height: 100%;
  overflow-y: auto;
  padding: 10px 20px 40px;
  max-width: 1000px;
  margin: 0 auto;
}
.settings-shell::-webkit-scrollbar { width: 4px; }
.settings-shell::-webkit-scrollbar-track { background: transparent; }
.settings-shell::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.settings-shell:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.16); }
.settings-shell__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--os-border-soft);
}
.settings-shell__tabs {
  display: flex;
  align-items: center;
  gap: 20px;
}
.settings-shell__tab {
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
.settings-shell__tab:hover {
  color: var(--os-text);
}
.settings-shell__tab.is-active {
  color: var(--os-text);
  font-weight: 600;
}
.settings-shell__tab.is-active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: var(--os-primary);
}
.settings-shell__body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
</style>
