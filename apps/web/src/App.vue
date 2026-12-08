<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import AppSidebar from '@/components/AppSidebar.vue'
import AppDialog from '@/components/AppDialog.vue'
import ItemInspectDrawer from '@/components/ItemInspectDrawer.vue'
import SourceReaderDrawer from '@/components/SourceReaderDrawer.vue'
import OsIcon from '@/components/OsIcon.vue'
import { useItemInspector } from '@/composables/useItemInspector'
import { useSourceReader } from '@/composables/useSourceReader'

const route = useRoute()
const { isOpen: inspectOpen, closeInspect } = useItemInspector()
const { isOpen: readerOpen, closeReader } = useSourceReader()
const COLLAPSE_KEY = 'gn_sidebar_collapsed'

const collapsed = ref(localStorage.getItem(COLLAPSE_KEY) === '1')
const mobileOpen = ref(false)
const isMobile = ref(false)

let media: MediaQueryList | null = null

const title = computed(() => String(route.meta.title ?? 'goodnews'))
const hint = computed(() => String(route.meta.hint ?? ''))
const isFlush = computed(() => route.name === 'chat')

function toggleSidebar() {
  collapsed.value = !collapsed.value
  localStorage.setItem(COLLAPSE_KEY, collapsed.value ? '1' : '0')
}

function syncMobile(event: MediaQueryListEvent | MediaQueryList) {
  isMobile.value = event.matches
  if (!event.matches) mobileOpen.value = false
}

watch(
  () => route.path,
  (path) => {
    if (path === '/' || path.startsWith('/settings')) {
      if (inspectOpen.value) closeInspect()
      if (readerOpen.value) closeReader()
    }
  }
)

onMounted(() => {
  media = window.matchMedia('(max-width: 900px)')
  syncMobile(media)
  media.addEventListener('change', syncMobile)
})

onBeforeUnmount(() => {
  media?.removeEventListener('change', syncMobile)
})
</script>

<template>
  <div class="os-app" :class="{ 'is-mobile-open': mobileOpen }">
    <div class="os-sidebar-host">
      <AppSidebar :collapsed="collapsed" @toggle="toggleSidebar" @navigate="mobileOpen = false" />
    </div>

    <div v-if="mobileOpen" class="os-backdrop" @click="mobileOpen = false" />

    <div class="os-main">
      <header class="os-topbar">
        <div class="os-topbar__left">
          <button
            v-if="isMobile"
            type="button"
            class="os-icon-btn"
            title="打开导航"
            @click="mobileOpen = true"
          >
            <OsIcon name="panel" :size="17" />
          </button>
          <h1 class="os-topbar__title">{{ title }}</h1>
          <span v-if="hint" class="os-topbar__hint">{{ hint }}</span>
        </div>
      </header>

      <div class="os-workspace">
        <main class="os-content" :class="{ 'is-flush': isFlush }">
          <RouterView v-slot="{ Component }">
            <KeepAlive>
              <component :is="Component" />
            </KeepAlive>
          </RouterView>
        </main>
        <SourceReaderDrawer />
        <ItemInspectDrawer />
      </div>
    </div>

    <AppDialog />
  </div>
</template>

<style scoped>
.os-app {
  display: flex;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  background: var(--os-bg);
  color: var(--os-text);
}

.os-sidebar-host {
  flex: none;
  height: 100%;
  z-index: 30;
  border-right: 1px solid var(--os-border-soft);
}

.os-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--os-bg);
}

.os-topbar {
  flex: none;
  height: var(--os-topbar-h);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 16px 0 20px;
  border-bottom: 1px solid var(--os-border-soft);
  background: var(--gn-card);
}

.os-topbar__left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.os-topbar__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--os-text);
  white-space: nowrap;
}

.os-topbar__hint {
  flex: 0 1 auto;
  min-width: 0;
  font-size: 12.5px;
  color: var(--os-text-4);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.os-topbar__hint::before {
  content: '·';
  margin-right: 6px;
}

.os-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: var(--os-radius-sm);
  background: transparent;
  color: var(--os-text-3);
}

.os-icon-btn:hover {
  background: var(--os-bg-hover);
  color: var(--os-text);
}

.os-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.os-content {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--os-bg);
}

.os-content.is-flush {
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.os-content > * {
  border-radius: 0;
  margin-top: 0;
  margin-bottom: 0;
}

.os-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: rgba(15, 17, 21, 0.32);
  backdrop-filter: blur(2px);
}

@media (max-width: 900px) {
  .os-sidebar-host {
    position: fixed;
    top: 0;
    left: 0;
    height: 100%;
    z-index: 50;
    transform: translateX(-100%);
    transition: transform var(--ds-duration-base) var(--ds-ease-in-out);
    box-shadow: 12px 0 32px rgba(0, 0, 0, 0.12);
  }

  .is-mobile-open .os-sidebar-host {
    transform: translateX(0);
  }

  .os-topbar {
    padding: 0 12px;
  }
}
</style>
