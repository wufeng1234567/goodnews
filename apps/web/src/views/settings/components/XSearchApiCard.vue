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
  <section class="settings__card xsearch-card">
    <header class="xsearch-card__head">
      <div>
        <strong>X 免登录采集与免费搜索索引</strong>
        <p class="xsearch-card__sub">默认通过博主库 + FxEmbed + 网页补搜；配置免费搜索索引可单次召回 10~20+ 推文。</p>
      </div>
      <span class="xsearch-card__badge is-api">零成本 · 默认开启</span>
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
  margin-top: var(--space-5);
  margin-bottom: var(--space-5);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-6);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}
.xsearch-card__head {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap;
}
.xsearch-card__head strong { font-size: var(--font-base); color: var(--color-text); }
.xsearch-card__sub { margin: 4px 0 0; font-size: var(--font-xs); color: var(--color-text-tertiary); }
.xsearch-card__badge {
  padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 500;
  border: 1px solid var(--color-border); color: var(--color-text-secondary); background: var(--color-bg);
}
.xsearch-card__badge.is-api {
  color: var(--color-success);
  border-color: color-mix(in srgb, var(--color-success) 40%, transparent);
}
.xsearch-row {
  display: grid; grid-template-columns: 120px 1fr; align-items: center; gap: var(--space-3);
}
.xsearch-row label { color: var(--color-text-secondary); font-size: var(--font-sm); }
.xsearch-row input,
.xsearch-row select {
  width: 100%; padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border); border-radius: var(--radius-sm);
  background: var(--color-bg); color: var(--color-text); font-size: var(--font-sm);
}
.xsearch-inline { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.xsearch-inline input { flex: 1; min-width: 180px; }
.xsearch-mini {
  flex: none; height: 32px; padding: 0 10px;
  border: 1px solid var(--color-border); border-radius: var(--radius-sm);
  background: var(--color-surface); color: var(--color-text-secondary); font-size: 12px; cursor: pointer;
}
.xsearch-mini:hover:not(:disabled) { border-color: var(--color-primary); color: var(--color-primary); }
.xsearch-link {
  flex: none; font-size: 12px; color: var(--color-primary); text-decoration: none; white-space: nowrap;
}
.xsearch-link:hover { text-decoration: underline; }
.xsearch-card__check {
  display: inline-flex; align-items: center; gap: 8px; font-size: var(--font-xs);
  color: var(--color-text-secondary); cursor: pointer;
}
.xsearch-card__hint { margin: 0; font-size: var(--font-xs); color: var(--color-text-tertiary); }
.xsearch-ok { margin: 0; color: var(--color-success); font-size: var(--font-xs); }
.xsearch-error { margin: 0; color: var(--color-danger); font-size: var(--font-xs); }
.xsearch-actions { display: flex; gap: var(--space-3); }
.xsearch-btn {
  border: none; border-radius: var(--radius-md); background: var(--color-primary); color: #fff;
  padding: var(--space-2) var(--space-5); font-size: var(--font-sm); font-weight: 600; cursor: pointer;
}
.xsearch-btn--ghost {
  background: var(--color-surface); border: 1px solid var(--color-border); color: var(--color-text-secondary);
}
.xsearch-result {
  padding: var(--space-3); border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-success) 10%, transparent); font-size: var(--font-sm);
}
.xsearch-result--bad { background: color-mix(in srgb, var(--color-danger) 10%, transparent); }
.xsearch-result p { margin: var(--space-1) 0 0; color: var(--color-text-secondary); font-size: var(--font-xs); }
</style>
