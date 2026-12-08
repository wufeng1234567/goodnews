<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  getXSearchConfig,
  testXSearchConfig,
  updateXSearchConfig,
  type XFreeIndexProvider,
  type XSearchConfigPublic,
  type XSearchTestResult
} from '@/api/x-search-config'

const SIGNUP_LINKS: Partial<Record<XFreeIndexProvider, string>> = {
  serper: 'https://serper.dev',
  brave: 'https://api.search.brave.com/app/keys',
  tavily: 'https://app.tavily.com'
}

const loading = ref(false)
const saving = ref(false)
const testing = ref(false)
const error = ref<string | null>(null)
const savedTip = ref<string | null>(null)
const indexProvider = ref<XFreeIndexProvider>('none')
const hasIndexApiKey = ref(false)
const indexApiKeyMasked = ref<string | null>(null)
const indexApiKeyInput = ref('')
const searxngBaseUrl = ref('http://127.0.0.1:8888')
const allowLocalCookieFallback = ref(false)
const testResult = ref<XSearchTestResult | null>(null)

const needsApiKey = computed(
  () =>
    indexProvider.value === 'serper' ||
    indexProvider.value === 'brave' ||
    indexProvider.value === 'tavily'
)
const signupUrl = computed(() => SIGNUP_LINKS[indexProvider.value] ?? null)

function applyConfig(res: XSearchConfigPublic) {
  indexProvider.value = res.indexProvider
  hasIndexApiKey.value = res.hasIndexApiKey
  indexApiKeyMasked.value = res.indexApiKeyMasked
  searxngBaseUrl.value = res.searxngBaseUrl
  allowLocalCookieFallback.value = res.allowLocalCookieFallback
  indexApiKeyInput.value = ''
}

async function load() {
  loading.value = true
  error.value = null
  try {
    applyConfig(await getXSearchConfig())
  } catch (err) {
    error.value = err instanceof Error ? err.message : '加载 X 采集配置失败'
  } finally {
    loading.value = false
  }
}

async function submit() {
  saving.value = true
  error.value = null
  savedTip.value = null
  testResult.value = null
  try {
    const res = await updateXSearchConfig({
      indexProvider: indexProvider.value,
      ...(indexApiKeyInput.value.trim() ? { indexApiKey: indexApiKeyInput.value.trim() } : {}),
      ...(indexProvider.value === 'searxng' ? { searxngBaseUrl: searxngBaseUrl.value.trim() } : {}),
      allowLocalCookieFallback: allowLocalCookieFallback.value
    })
    applyConfig(res)
    savedTip.value = '已保存'
  } catch (err) {
    error.value = err instanceof Error ? err.message : '保存配置失败'
  } finally {
    saving.value = false
  }
}

async function clearSavedKey() {
  saving.value = true
  error.value = null
  savedTip.value = null
  try {
    applyConfig(await updateXSearchConfig({ clearIndexApiKey: true }))
    savedTip.value = '已清空 Key'
  } catch (err) {
    error.value = err instanceof Error ? err.message : '清空失败'
  } finally {
    saving.value = false
  }
}

async function runTest() {
  testing.value = true
  error.value = null
  savedTip.value = null
  testResult.value = null
  try {
    testResult.value = await testXSearchConfig()
  } catch (err) {
    error.value = err instanceof Error ? err.message : '测试连通失败'
  } finally {
    testing.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <section class="xsearch-card">
    <header class="xsearch-card__head">
      <div>
        <strong>X 免登录采集与免费搜索索引</strong>
        <p class="xsearch-card__sub">默认通过博主库与网页补搜；配置免费搜索索引可扩大单次召回量。</p>
      </div>
      <span class="xsearch-card__badge is-api">默认开启</span>
    </header>

    <p v-if="loading" class="xsearch-card__hint">读取中…</p>

    <template v-else>
      <div class="xsearch-row">
        <label for="x-free-index-provider">搜索索引</label>
        <select id="x-free-index-provider" v-model="indexProvider">
          <option value="none">不启用（博主库 + 内置补搜）</option>
          <option value="serper">Serper（Google 索引 · 2,500 次免费）</option>
          <option value="brave">Brave Search API（2,000 次/月免费）</option>
          <option value="tavily">Tavily（1,000 次/月免费）</option>
          <option value="searxng">本地 SearXNG（自建零费用）</option>
        </select>
      </div>

      <div v-if="needsApiKey" class="xsearch-row">
        <label for="x-free-index-key">API Key</label>
        <div class="xsearch-inline">
          <input
            id="x-free-index-key"
            v-model="indexApiKeyInput"
            type="password"
            autocomplete="off"
            :placeholder="
              hasIndexApiKey && indexApiKeyMasked
                ? `已保存 ${indexApiKeyMasked}（留空保持不变）`
                : '输入免费层 API Key'
            "
          />
          <button
            v-if="hasIndexApiKey"
            type="button"
            class="xsearch-mini"
            :disabled="saving"
            @click="clearSavedKey"
          >
            清空 Key
          </button>
          <a
            v-if="signupUrl"
            class="xsearch-link"
            :href="signupUrl"
            target="_blank"
            rel="noreferrer"
          >
            申请免费 Key ↗
          </a>
        </div>
      </div>

      <div v-if="indexProvider === 'searxng'" class="xsearch-row">
        <label for="x-searxng-url">SearXNG 地址</label>
        <input
          id="x-searxng-url"
          v-model="searxngBaseUrl"
          type="url"
          placeholder="http://127.0.0.1:8888"
        />
      </div>

      <label class="xsearch-card__check">
        <input v-model="allowLocalCookieFallback" type="checkbox" />
        <span>允许回退本地 X Cookie 抓包（存在封号风险）</span>
      </label>

      <p v-if="savedTip" class="xsearch-ok">{{ savedTip }}</p>
      <p v-if="error" class="xsearch-error">{{ error }}</p>

      <div class="xsearch-actions">
        <button type="button" class="xsearch-btn" :disabled="saving" @click="submit">
          {{ saving ? '保存中…' : '保存' }}
        </button>
        <button
          type="button"
          class="xsearch-btn xsearch-btn--ghost"
          :disabled="testing"
          @click="runTest"
        >
          {{ testing ? '探测中…' : '测试连通' }}
        </button>
      </div>

      <div
        v-if="testResult"
        class="xsearch-result"
        :class="{ 'xsearch-result--bad': !testResult.ok }"
      >
        <strong>{{ testResult.ok ? '连通成功' : '探测失败' }}</strong>
        <p>{{ testResult.message }}</p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.xsearch-card {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 20px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius);
  background: var(--gn-card);
}
.xsearch-card__head {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap;
}
.xsearch-card__head strong { font-size: 14.5px; color: var(--os-text); }
.xsearch-card__sub { margin: 3px 0 0; font-size: 12px; color: var(--os-text-3); }
.xsearch-card__badge {
  padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 500;
  border: 1px solid var(--os-border); color: var(--os-text-2); background: var(--os-bg);
}
.xsearch-card__badge.is-api {
  color: var(--os-success);
  border-color: color-mix(in srgb, var(--os-success) 40%, transparent);
}
.xsearch-row {
  display: grid; grid-template-columns: 112px 1fr; align-items: center; gap: 12px;
}
.xsearch-row label { color: var(--os-text-2); font-size: 13px; }
.xsearch-row input,
.xsearch-row select {
  width: 100%; height: 34px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--os-bg); color: var(--os-text); font-size: 13px; outline: none;
}
.xsearch-inline { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.xsearch-inline input { flex: 1; min-width: 180px; }
.xsearch-mini {
  flex: none; height: 32px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.xsearch-mini:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.xsearch-link {
  flex: none; font-size: 12px; color: var(--os-primary); text-decoration: none; white-space: nowrap;
}
.xsearch-link:hover { text-decoration: underline; }
.xsearch-card__check {
  display: inline-flex; align-items: center; gap: 8px; font-size: 12px;
  color: var(--os-text-2); cursor: pointer;
}
.xsearch-card__hint { margin: 0; font-size: 12px; color: var(--os-text-3); }
.xsearch-ok { margin: 0; color: var(--os-success); font-size: 12px; }
.xsearch-error { margin: 0; color: var(--os-danger); font-size: 12px; }
.xsearch-actions { display: flex; gap: 10px; }
.xsearch-btn {
  height: 32px; padding: 0 16px; border: none; border-radius: 8px;
  background: var(--os-primary); color: #fff; font-size: 13px; font-weight: 500; cursor: pointer;
}
.xsearch-btn--ghost {
  background: var(--gn-card); border: 1px solid var(--os-border); color: var(--os-text-2); font-weight: 400;
}
.xsearch-result {
  padding: 12px; border-radius: 9px;
  background: color-mix(in srgb, var(--os-success) 10%, transparent); font-size: 13px;
}
.xsearch-result--bad { background: color-mix(in srgb, var(--os-danger) 10%, transparent); }
.xsearch-result p { margin: 4px 0 0; color: var(--os-text-2); font-size: 12px; }
@media (max-width: 640px) {
  .xsearch-row { grid-template-columns: 1fr; gap: 6px; }
}
</style>
