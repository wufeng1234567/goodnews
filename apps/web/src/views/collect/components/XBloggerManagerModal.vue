<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { XAccountView } from '@/api/x-accounts'
import {
  listCuratedXBloggers,
  type CuratedXBloggerPreset,
  type XBloggerView,
  type XFollowingCandidate
} from '@/api/x-bloggers'

const props = defineProps<{
  open: boolean
  bloggers: XBloggerView[]
  groups: string[]
  accounts: XAccountView[]
  followingUsers: XFollowingCandidate[]
  followingAccountHandle: string | null
  syncingFollowing: boolean
}>()

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'add-raw', payload: { rawText: string; groupName: string }): void
  (event: 'add-candidates', payload: { items: XFollowingCandidate[]; groupName: string; accountId: string }): void
  (event: 'patch-blogger', payload: { id: string; patch: { groupName?: string; enabled?: boolean; pinned?: boolean } }): void
  (event: 'remove-blogger', id: string): void
  (event: 'sync-following', accountId: string): void
  (event: 'capture-single', handle: string): void
  (event: 'import-curated', handles?: string[]): void
}>()

const subTab = ref<'list' | 'presets' | 'sync'>('list')
const pasteText = ref('')
const addGroup = ref('AI 羊毛')
const listSearch = ref('')
const listGroup = ref('all')

const presets = ref<CuratedXBloggerPreset[]>([])
const presetsLoading = ref(false)
const presetsError = ref<string | null>(null)
const presetGroup = ref('all')

const syncAccountId = ref('')
const syncSearch = ref('')
const syncTargetGroup = ref('AI 干货')
const selectedHandles = ref<Set<string>>(new Set())

const GROUP_PRESETS = ['AI 羊毛', 'AI 干货', '时政', '科技工具', '其他']

const mergedGroups = computed(() => [...new Set([...GROUP_PRESETS, ...props.groups])])
const readyAccounts = computed(() =>
  props.accounts.filter((a) => a.hasCookie && a.healthStatus !== 'suspended')
)
const trackedHandleSet = computed(
  () => new Set(props.bloggers.map((b) => b.handle.trim().toLowerCase()))
)
const presetGroups = computed(() => ['all', ...new Set(presets.value.map((p) => p.groupName))])
const filteredPresets = computed(() =>
  presets.value.filter((p) => presetGroup.value === 'all' || p.groupName === presetGroup.value)
)
const untrackedPresetsCount = computed(
  () => presets.value.filter((p) => !isPresetTracked(p)).length
)

function isPresetTracked(preset: CuratedXBloggerPreset): boolean {
  return trackedHandleSet.value.has(preset.handle.trim().toLowerCase())
}

async function loadPresets() {
  presetsLoading.value = true
  presetsError.value = null
  try {
    const res = await listCuratedXBloggers()
    presets.value = res.items
  } catch (err) {
    presetsError.value = err instanceof Error ? err.message : '加载推荐清单失败'
  } finally {
    presetsLoading.value = false
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return
    if (!syncAccountId.value && readyAccounts.value.length > 0) {
      const def =
        readyAccounts.value.find((a) => a.isDefault) ??
        readyAccounts.value.find((a) => a.role === 'main') ??
        readyAccounts.value[0]
      syncAccountId.value = def?.id ?? ''
    }
    if (presets.value.length === 0) {
      void loadPresets()
    }
  },
  { immediate: true }
)

watch(subTab, (tab) => {
  if (tab === 'presets' && props.open) {
    void loadPresets()
  }
})

const filteredBloggers = computed(() => {
  const q = listSearch.value.trim().toLowerCase()
  return props.bloggers.filter((b) => {
    if (listGroup.value !== 'all' && b.groupName !== listGroup.value) return false
    if (q) {
      const hay = `${b.handle} ${b.displayName ?? ''} ${b.groupName}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
})

const filteredFollowing = computed(() => {
  const q = syncSearch.value.trim().toLowerCase()
  return props.followingUsers.filter((u) => {
    if (!q) return true
    return `${u.handle} ${u.displayName ?? ''} ${u.bio ?? ''}`.toLowerCase().includes(q)
  })
})

function submitPaste() {
  if (!pasteText.value.trim()) return
  emit('add-raw', { rawText: pasteText.value.trim(), groupName: addGroup.value.trim() || 'AI 羊毛' })
  pasteText.value = ''
}

function toggleSelectHandle(handle: string) {
  const next = new Set(selectedHandles.value)
  if (next.has(handle)) next.delete(handle)
  else next.add(handle)
  selectedHandles.value = next
}

function selectAllNotTracked() {
  const next = new Set(selectedHandles.value)
  for (const u of filteredFollowing.value) {
    if (!u.alreadyTracked) next.add(u.handle)
  }
  selectedHandles.value = next
}

function clearSelected() {
  selectedHandles.value = new Set()
}

function submitCandidates() {
  const picked = props.followingUsers.filter((u) => selectedHandles.value.has(u.handle))
  if (picked.length === 0) return
  emit('add-candidates', {
    items: picked,
    groupName: syncTargetGroup.value.trim() || 'AI 干货',
    accountId: syncAccountId.value
  })
  selectedHandles.value = new Set()
}

function onKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && props.open) emit('close')
}

onMounted(() => window.addEventListener('keydown', onKeyDown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeyDown))
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="xbm-backdrop" @click.self="emit('close')">
      <div class="xbm-modal" role="dialog" aria-label="关注博主管理">
        <header class="xbm-head">
          <div class="xbm-tabs">
            <button
              type="button"
              :class="{ 'is-active': subTab === 'list' }"
              @click="subTab = 'list'"
            >
              重点名单 ({{ bloggers.length }})
            </button>
            <button
              type="button"
              :class="{ 'is-active': subTab === 'presets' }"
              @click="subTab = 'presets'"
            >
              免登录推荐
            </button>
            <button
              type="button"
              :class="{ 'is-active': subTab === 'sync' }"
              @click="subTab = 'sync'"
            >
              从 X 同步关注
            </button>
          </div>
          <button type="button" class="xbm-close" @click="emit('close')">关闭</button>
        </header>

        <div v-if="subTab === 'list'" class="xbm-body">
          <div class="xbm-add-box">
            <textarea
              v-model="pasteText"
              rows="2"
              placeholder="粘贴 X 博主主页链接或 @用户名（支持多行批量导入，如 https://x.com/zhuxufng154415 或 @BanXian）"
            />
            <div class="xbm-add-bar">
              <select v-model="addGroup" class="xbm-select">
                <option v-for="g in mergedGroups" :key="g" :value="g">{{ g }}</option>
              </select>
              <button
                type="button"
                class="xbm-btn xbm-btn--primary"
                :disabled="!pasteText.trim()"
                @click="submitPaste"
              >
                加入名单
              </button>
            </div>
          </div>

          <div class="xbm-filter">
            <input v-model="listSearch" type="search" placeholder="搜索博主 @handle / 昵称…" />
            <select v-model="listGroup" class="xbm-select">
              <option value="all">全部分组</option>
              <option v-for="g in mergedGroups" :key="g" :value="g">{{ g }}</option>
            </select>
          </div>

          <ul class="xbm-scroll">
            <li v-if="filteredBloggers.length === 0" class="xbm-empty">暂无符合条件的重点博主。</li>
            <li
              v-for="b in filteredBloggers"
              :key="b.id"
              class="xbm-row"
              :class="{ 'is-off': !b.enabled }"
            >
              <div class="xbm-row__main">
                <div class="xbm-row__top">
                  <button
                    type="button"
                    class="xbm-pin"
                    :class="{ 'is-on': b.pinned }"
                    :title="b.pinned ? '取消置顶' : '置顶博主'"
                    @click="emit('patch-blogger', { id: b.id, patch: { pinned: !b.pinned } })"
                  >
                    ★
                  </button>
                  <a
                    :href="`https://x.com/${b.handle}`"
                    target="_blank"
                    rel="noreferrer"
                    class="xbm-handle"
                  >
                    @{{ b.handle }}
                  </a>
                  <span v-if="b.displayName" class="xbm-name">{{ b.displayName }}</span>
                </div>
                <p v-if="b.lastError" class="xbm-row__err">{{ b.lastError }}</p>
              </div>

              <div class="xbm-row__ops">
                <select
                  :value="b.groupName"
                  class="xbm-mini-select"
                  @change="
                    emit('patch-blogger', {
                      id: b.id,
                      patch: { groupName: ($event.target as HTMLSelectElement).value }
                    })
                  "
                >
                  <option v-for="g in mergedGroups" :key="g" :value="g">{{ g }}</option>
                </select>
                <button
                  type="button"
                  class="xbm-mini-btn"
                  title="仅抓取该博主"
                  @click="emit('capture-single', b.handle)"
                >
                  单抓
                </button>
                <button
                  type="button"
                  class="xbm-mini-btn"
                  @click="emit('patch-blogger', { id: b.id, patch: { enabled: !b.enabled } })"
                >
                  {{ b.enabled ? '停用' : '启用' }}
                </button>
                <button
                  type="button"
                  class="xbm-mini-btn is-danger"
                  @click="emit('remove-blogger', b.id)"
                >
                  移除
                </button>
              </div>
            </li>
          </ul>
        </div>

        <div v-else-if="subTab === 'presets'" class="xbm-body">
          <div class="xbm-sync-bar">
            <select v-model="presetGroup" class="xbm-select">
              <option v-for="g in presetGroups" :key="g" :value="g">
                {{ g === 'all' ? '全部分组' : g }}
              </option>
            </select>
            <button
              type="button"
              class="xbm-btn xbm-btn--primary"
              :disabled="untrackedPresetsCount === 0"
              @click="emit('import-curated')"
            >
              一键导入未添加 ({{ untrackedPresetsCount }})
            </button>
          </div>

          <p v-if="presetsError" class="xbm-row__err">{{ presetsError }}</p>

          <div v-if="presetsLoading && presets.length === 0" class="xbm-loading">
            <div v-for="n in 5" :key="n" class="xbm-sk" />
          </div>

          <ul v-else-if="filteredPresets.length > 0" class="xbm-scroll">
            <li v-for="p in filteredPresets" :key="p.handle" class="xbm-row">
              <div class="xbm-row__main">
                <div class="xbm-row__top">
                  <a
                    class="xbm-handle"
                    :href="`https://x.com/${p.handle}`"
                    target="_blank"
                    rel="noreferrer"
                  >
                    @{{ p.handle }}
                  </a>
                  <span class="xbm-name">{{ p.displayName }}</span>
                  <span class="xbm-group-pill">{{ p.groupName }}</span>
                </div>
                <p class="xbm-bio">{{ p.bio }}</p>
              </div>
              <div class="xbm-row__ops">
                <span v-if="isPresetTracked(p)" class="xbm-tracked">已追踪</span>
                <button
                  v-else
                  type="button"
                  class="xbm-mini-btn"
                  @click="emit('import-curated', [p.handle])"
                >
                  加入
                </button>
              </div>
            </li>
          </ul>

          <p v-else class="xbm-empty">当前分组暂无推荐博主。</p>
        </div>

        <div v-else class="xbm-body">
          <div class="xbm-sync-bar">
            <select v-model="syncAccountId" class="xbm-select">
              <option v-if="readyAccounts.length === 0" value="">暂无已登录账号</option>
              <option v-for="acc in readyAccounts" :key="acc.id" :value="acc.id">
                {{ acc.handle ? `@${acc.handle}` : acc.label }}（{{ acc.role === 'main' ? '主号' : '采集号' }}）
              </option>
            </select>
            <button
              type="button"
              class="xbm-btn xbm-btn--primary"
              :disabled="!syncAccountId || syncingFollowing"
              @click="emit('sync-following', syncAccountId)"
            >
              {{ syncingFollowing ? '后台同步中…' : '拉取我的关注' }}
            </button>
          </div>

          <div v-if="syncingFollowing" class="xbm-loading">
            <div v-for="n in 5" :key="n" class="xbm-sk" />
          </div>

          <template v-else-if="followingUsers.length > 0">
            <div class="xbm-filter">
              <input v-model="syncSearch" type="search" placeholder="筛选已同步关注人…" />
              <button type="button" class="xbm-mini-btn" @click="selectAllNotTracked">
                全选未追踪
              </button>
              <button type="button" class="xbm-mini-btn" @click="clearSelected">清空</button>
            </div>

            <ul class="xbm-scroll">
              <li
                v-for="u in filteredFollowing"
                :key="u.handle"
                class="xbm-row"
                @click="!u.alreadyTracked && toggleSelectHandle(u.handle)"
              >
                <label class="xbm-check">
                  <input
                    type="checkbox"
                    :disabled="u.alreadyTracked"
                    :checked="u.alreadyTracked || selectedHandles.has(u.handle)"
                    @change.stop="toggleSelectHandle(u.handle)"
                  />
                  <div>
                    <div class="xbm-row__top">
                      <strong class="xbm-handle">@{{ u.handle }}</strong>
                      <span v-if="u.displayName" class="xbm-name">{{ u.displayName }}</span>
                      <span v-if="u.alreadyTracked" class="xbm-tracked">已追踪</span>
                    </div>
                    <p v-if="u.bio" class="xbm-bio">{{ u.bio }}</p>
                  </div>
                </label>
              </li>
            </ul>

            <footer class="xbm-sync-foot">
              <span>{{ followingAccountHandle ? `@${followingAccountHandle}` : '当前账号' }} 共 {{ followingUsers.length }} 位关注 · 已选 {{ selectedHandles.size }} 位</span>
              <div class="xbm-add-bar">
                <select v-model="syncTargetGroup" class="xbm-select">
                  <option v-for="g in mergedGroups" :key="g" :value="g">{{ g }}</option>
                </select>
                <button
                  type="button"
                  class="xbm-btn xbm-btn--primary"
                  :disabled="selectedHandles.size === 0"
                  @click="submitCandidates"
                >
                  导入已选
                </button>
              </div>
            </footer>
          </template>

          <p v-else class="xbm-empty">
            选择要同步的 X 登录号后点击「拉取我的关注」，即可批量勾选导入高价值博主。
          </p>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.xbm-backdrop {
  position: fixed; inset: 0; z-index: 60;
  display: grid; place-items: center; padding: 16px;
  background: rgba(15, 23, 42, 0.42);
}
.xbm-modal {
  width: min(740px, 100%); max-height: 85vh; display: flex; flex-direction: column;
  border-radius: 12px; border: 1px solid var(--os-border); background: var(--gn-card);
  box-shadow: 0 18px 42px rgba(15, 23, 42, 0.2); overflow: hidden;
}
.xbm-head {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 12px 16px; border-bottom: 1px solid var(--os-border-soft);
}
.xbm-tabs { display: flex; gap: 6px; }
.xbm-tabs button {
  height: 29px; padding: 0 12px; border: none; border-radius: 7px;
  background: transparent; color: var(--os-text-3); font-size: 13px; cursor: pointer;
}
.xbm-tabs button.is-active { background: var(--os-bg-subtle); color: var(--os-text); font-weight: 600; }
.xbm-close {
  height: 28px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.xbm-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; min-height: 0; flex: 1; }
.xbm-add-box { display: flex; flex-direction: column; gap: 8px; }
.xbm-add-box textarea {
  width: 100%; padding: 8px 10px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--os-bg); color: var(--os-text); font-size: 12.5px; outline: none; resize: vertical;
}
.xbm-add-bar, .xbm-sync-bar, .xbm-filter { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.xbm-filter input {
  flex: 1; min-width: 160px; height: 30px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 8px; background: var(--os-bg); color: var(--os-text); font-size: 12.5px; outline: none;
}
.xbm-select {
  height: 30px; padding: 0 9px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text); font-size: 12.5px;
}
.xbm-btn {
  height: 30px; padding: 0 12px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px; cursor: pointer; white-space: nowrap;
}
.xbm-btn--primary { border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500; }
.xbm-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.xbm-scroll {
  list-style: none; margin: 0; padding: 0; flex: 1; min-height: 160px; max-height: 44vh;
  overflow-y: auto; display: flex; flex-direction: column; gap: 2px;
}
.xbm-scroll::-webkit-scrollbar { width: 5px; }
.xbm-scroll::-webkit-scrollbar-thumb { background: transparent; border-radius: 999px; }
.xbm-scroll:hover::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.45); }
.xbm-row {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 8px 10px; border-radius: 8px;
}
.xbm-row:hover { background: var(--os-bg-subtle); }
.xbm-row.is-off { opacity: 0.55; }
.xbm-row__main { min-width: 0; flex: 1; }
.xbm-row__top { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.xbm-pin { border: none; background: none; color: var(--os-text-4); cursor: pointer; padding: 0; font-size: 13px; }
.xbm-pin.is-on { color: #eab308; }
.xbm-handle { font-size: 13px; font-weight: 600; color: var(--os-text); text-decoration: none; }
.xbm-handle:hover { color: var(--os-primary); }
.xbm-name { font-size: 12px; color: var(--os-text-3); }
.xbm-row__err { margin: 2px 0 0; font-size: 11.5px; color: var(--os-danger); }
.xbm-row__ops { display: flex; align-items: center; gap: 5px; flex: none; }
.xbm-mini-select {
  height: 24px; padding: 0 5px; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11.5px;
}
.xbm-mini-btn {
  height: 24px; padding: 0 8px; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.xbm-mini-btn.is-danger { color: var(--os-danger); }
.xbm-check { display: flex; align-items: flex-start; gap: 9px; width: 100%; cursor: pointer; }
.xbm-tracked {
  padding: 1px 6px; border-radius: 999px; background: var(--dsw-static-green-100);
  color: var(--os-success); font-size: 11px;
}
.xbm-group-pill {
  padding: 1px 6px; border-radius: 999px; background: var(--os-bg-subtle);
  color: var(--os-text-3); font-size: 11px;
}
.xbm-bio { margin: 2px 0 0; font-size: 11.5px; color: var(--os-text-3); line-height: 1.4; }
.xbm-sync-foot {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
  padding-top: 8px; border-top: 1px solid var(--os-border-soft); font-size: 12px; color: var(--os-text-3);
}
.xbm-loading { display: flex; flex-direction: column; gap: 8px; padding: 8px 0; }
.xbm-sk {
  height: 40px; border-radius: 8px;
  background: linear-gradient(90deg, var(--os-bg-subtle) 25%, rgba(148, 163, 184, 0.14) 50%, var(--os-bg-subtle) 75%);
  background-size: 200% 100%; animation: xbm-shimmer 1.3s infinite;
}
@keyframes xbm-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
.xbm-empty { margin: 16px 0; text-align: center; font-size: 12.5px; color: var(--os-text-4); }
</style>
