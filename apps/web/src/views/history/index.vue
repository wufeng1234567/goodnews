<script setup lang="ts">
import { ref, watch } from 'vue'
import BookmarksPanel from './components/BookmarksPanel.vue'
import CollectHistoryPanel from './components/CollectHistoryPanel.vue'
import EvaluationHistoryPanel from './components/EvaluationHistoryPanel.vue'
import InspectHistoryPanel from './components/InspectHistoryPanel.vue'

const HISTORY_TAB_KEY = 'goodnews:history:tab:v1'
type HistoryTab = 'bookmarks' | 'diagnoses' | 'collect' | 'evaluations'

function loadSavedTab(): HistoryTab {
  try {
    const val = localStorage.getItem(HISTORY_TAB_KEY)
    return val === 'diagnoses' || val === 'collect' || val === 'evaluations' ? val : 'bookmarks'
  } catch {
    return 'bookmarks'
  }
}

const tab = ref<HistoryTab>(loadSavedTab())
watch(tab, (val) => {
  try {
    localStorage.setItem(HISTORY_TAB_KEY, val)
  } catch {
    // 忽略存储受限模式
  }
})
</script>

<template>
  <section class="history">
    <nav class="history__tabs" role="tablist" aria-label="记录与收藏分类">
      <button
        type="button"
        class="history__tab"
        :class="{ 'is-active': tab === 'bookmarks' }"
        @click="tab = 'bookmarks'"
      >
        收藏夹
      </button>
      <button
        type="button"
        class="history__tab"
        :class="{ 'is-active': tab === 'diagnoses' }"
        @click="tab = 'diagnoses'"
      >
        鉴定记录
      </button>
      <button
        type="button"
        class="history__tab"
        :class="{ 'is-active': tab === 'collect' }"
        @click="tab = 'collect'"
      >
        搜索与汇总
      </button>
      <button
        type="button"
        class="history__tab"
        :class="{ 'is-active': tab === 'evaluations' }"
        @click="tab = 'evaluations'"
      >
        评价记录
      </button>
    </nav>

    <KeepAlive>
      <BookmarksPanel v-if="tab === 'bookmarks'" />
      <InspectHistoryPanel v-else-if="tab === 'diagnoses'" />
      <CollectHistoryPanel v-else-if="tab === 'collect'" />
      <EvaluationHistoryPanel v-else />
    </KeepAlive>
  </section>
</template>

<style scoped>
.history {
  height: 100%;
  overflow-y: auto;
  padding: 10px 20px 40px;
  max-width: 1000px;
  margin: 0 auto;
}
.history::-webkit-scrollbar { width: 4px; }
.history::-webkit-scrollbar-track { background: transparent; }
.history::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.history:hover::-webkit-scrollbar-thumb { background: rgba(22, 29, 41, 0.15); }
.history__tabs {
  display: flex; align-items: center; gap: 20px;
  margin-bottom: 14px; border-bottom: 1px solid var(--os-border-soft);
}
.history__tab {
  position: relative; height: 40px; padding: 0 2px; border: none; background: transparent;
  color: var(--os-text-3); font-family: inherit; font-size: 13.5px; font-weight: 500;
  cursor: pointer; white-space: nowrap;
}
.history__tab:hover { color: var(--os-text); }
.history__tab.is-active { color: var(--os-text); font-weight: 600; }
.history__tab.is-active::after {
  content: ''; position: absolute; left: 0; right: 0; bottom: -1px;
  height: 2px; border-radius: 2px; background: var(--os-primary);
}
</style>
