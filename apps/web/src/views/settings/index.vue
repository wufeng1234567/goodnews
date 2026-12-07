<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useDelayedLoading } from '@/composables/useDelayedLoading'
import { useModelConfig } from './composables/useModelConfig'
import PlatformAuthCard from './components/PlatformAuthCard.vue'
import XSearchApiCard from './components/XSearchApiCard.vue'
import type { ModelConfigPublic } from '@/api/resources'

const {
  config,
  availableModels,
  modelsLoading,
  modelsError,
  loading,
  saving,
  testing,
  error,
  savedTip,
  testResult,
  load,
  loadAvailableModels,
  save,
  test
} = useModelConfig()

const manualModel = ref(false)
const showLoading = useDelayedLoading(loading, 180)

const form = reactive({
  provider: 'openai-compatible' as ModelConfigPublic['provider'],
  baseUrl: '',
  model: '',
  apiKey: ''
})

const providers = [
  { value: 'openai-compatible', label: 'OpenAI-compatible' },
  { value: 'openai', label: 'OpenAI Chat Completions' },
  { value: 'deepseek', label: 'DeepSeek' }
]

const presets = [
  {
    label: '本地网关预设',
    provider: 'openai-compatible' as ModelConfigPublic['provider'],
    baseUrl: 'http://127.0.0.1:3425/v1',
    model: 'workbuddy/deepseek-v4.1-flash'
  },
  {
    label: 'DeepSeek 官方',
    provider: 'deepseek' as ModelConfigPublic['provider'],
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash'
  }
]

const hasModelDropdown = computed(() => availableModels.value.length > 0 && !manualModel.value)
const currentModelMissingFromList = computed(
  () => Boolean(form.model) && !availableModels.value.some((m) => m.id === form.model)
)

function modelOptionText(item: (typeof availableModels.value)[number]): string {
  const tags: string[] = []
  if (item.costTier === 'flash') tags.push('推荐·轻量')
  else if (item.costTier === 'high') tags.push('高价')
  if (item.vision) tags.push('视觉')
  if (item.webSearch) tags.push('联网')
  return tags.length > 0 ? `${item.id}（${tags.join(' · ')}）` : item.id
}

function applyPreset(preset: (typeof presets)[number]) {
  form.provider = preset.provider
  form.baseUrl = preset.baseUrl
  form.model = preset.model
  void loadAvailableModels(preset.baseUrl)
}

async function submit() {
  await save({
    provider: form.provider,
    baseUrl: form.baseUrl,
    model: form.model,
    ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {})
  })
  form.apiKey = ''
}

onMounted(async () => {
  await load()
  if (config.value) {
    form.provider = config.value.provider
    form.baseUrl = config.value.baseUrl
    form.model = config.value.model
    void loadAvailableModels(config.value.baseUrl)
  }
})
</script>

<template>
  <section class="settings">
    <p class="settings__intro">配置保存在本机数据库，密钥加密存储，接口仅返回掩码。</p>

    <div v-if="showLoading && !config" class="settings__card">读取中…</div>

    <form v-else class="settings__card" @submit.prevent="submit">
      <div class="settings__row">
        <label for="provider">API 类型</label>
        <select id="provider" v-model="form.provider">
          <option v-for="item in providers" :key="item.value" :value="item.value">
            {{ item.label }}
          </option>
        </select>
      </div>

      <div class="settings__row">
        <label for="baseUrl">Base URL</label>
        <input id="baseUrl" v-model="form.baseUrl" placeholder="http://127.0.0.1:3425/v1" />
      </div>

      <div class="settings__row">
        <label for="model">模型名称</label>
        <div class="settings__model-box">
          <select v-if="hasModelDropdown" id="model" v-model="form.model">
            <option v-if="currentModelMissingFromList" :value="form.model">{{ form.model }}</option>
            <option v-for="item in availableModels" :key="item.id" :value="item.id">
              {{ modelOptionText(item) }}
            </option>
          </select>
          <input v-else id="model" v-model="form.model" placeholder="deepseek-flash" />
          <button
            type="button"
            class="settings__mini"
            :disabled="modelsLoading"
            title="从当前网关拉取可用模型列表"
            @click="loadAvailableModels(form.baseUrl)"
          >
            {{ modelsLoading ? '刷新…' : '刷新' }}
          </button>
          <button
            v-if="availableModels.length > 0"
            type="button"
            class="settings__mini"
            @click="manualModel = !manualModel"
          >
            {{ manualModel ? '选列表' : '手填' }}
          </button>
        </div>
      </div>

      <div class="settings__row">
        <label for="apiKey">API Key</label>
        <input
          id="apiKey"
          v-model="form.apiKey"
          type="password"
          :placeholder="config?.apiKeyMasked ?? '未配置'"
          autocomplete="off"
        />
      </div>

      <div class="settings__presets">
        <span>预设：</span>
        <button
          v-for="preset in presets"
          :key="preset.label"
          type="button"
          class="settings__chip"
          @click="applyPreset(preset)"
        >
          {{ preset.label }}
        </button>
        <span v-if="modelsError" class="settings__model-tip">{{ modelsError }}</span>
      </div>

      <p v-if="config" class="settings__meta">
        当前：{{ config.provider }} / {{ config.model }} · Key
        {{ config.apiKeyMasked ?? '未配置' }}
      </p>
      <p v-if="savedTip" class="settings__ok">{{ savedTip }}</p>
      <p v-if="error" class="settings__error">{{ error }}</p>

      <div class="settings__actions">
        <button type="submit" class="settings__btn" :disabled="saving">
          {{ saving ? '保存中…' : '保存' }}
        </button>
        <button
          type="button"
          class="settings__btn settings__btn--ghost"
          :disabled="testing"
          @click="test"
        >
          {{ testing ? '探测中…' : '测试连接' }}
        </button>
      </div>

      <div
        v-if="testResult"
        class="settings__result"
        :class="{ 'settings__result--bad': !testResult.ok }"
      >
        <strong>{{ testResult.ok ? '连接成功' : '连接失败' }}</strong>
        <p>{{ testResult.message }}</p>
        <div class="settings__caps">
          <span class="settings__cap" :class="testResult.text ? 'is-ok' : 'is-no'">
            文本：{{ testResult.text ? '可用' : '不可用' }}
          </span>
          <span class="settings__cap" :class="testResult.tools ? 'is-ok' : 'is-no'">
            工具：{{ testResult.tools ? '可用' : '不支持' }}
          </span>
          <span class="settings__cap" :class="testResult.vision ? 'is-ok' : 'is-no'">
            视觉：{{ testResult.vision ? '可用' : '不支持' }}
          </span>
          <span class="settings__cap" :class="testResult.webSearch ? 'is-ok' : 'is-no'">
            联网：{{ testResult.webSearch ? '原生可用' : '走检索链' }}
          </span>
        </div>
      </div>
    </form>

    <XSearchApiCard />

    <PlatformAuthCard />
  </section>
</template>

<style scoped>
.settings {
  height: 100%;
  overflow-y: auto;
  padding: 24px 20px 40px;
  max-width: 760px;
  margin: 0 auto;
}
.settings__intro { margin: 0 0 16px; color: var(--os-text-3); font-size: 13px; }
.settings__card {
  display: flex; flex-direction: column; gap: var(--space-4); padding: var(--space-6);
  border: 1px solid var(--color-border); border-radius: var(--radius-lg); background: var(--color-surface);
}
.settings__row {
  display: grid; grid-template-columns: 120px 1fr; align-items: center; gap: var(--space-3);
}
.settings__row label { color: var(--color-text-secondary); font-size: var(--font-sm); }
.settings__row input,
.settings__row select {
  width: 100%; padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-bg);
}
.settings__model-box { display: flex; align-items: center; gap: 6px; min-width: 0; }
.settings__model-box select,
.settings__model-box input { flex: 1; min-width: 0; }
.settings__mini {
  flex: none; height: 32px; padding: 0 10px;
  border: 1px solid var(--color-border); border-radius: var(--radius-sm);
  background: var(--color-surface); color: var(--color-text-secondary); font-size: 12px; cursor: pointer;
}
.settings__mini:hover:not(:disabled) { border-color: var(--color-primary); color: var(--color-primary); }
.settings__mini:disabled { opacity: 0.55; cursor: not-allowed; }
.settings__presets {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2);
  font-size: var(--font-xs); color: var(--color-text-tertiary);
}
.settings__chip {
  border: 1px solid var(--color-border); border-radius: 999px; background: var(--color-surface);
  padding: 4px 10px; font-size: var(--font-xs); cursor: pointer;
}
.settings__model-tip { color: var(--color-text-tertiary); }
.settings__meta { margin: 0; color: var(--color-text-tertiary); font-size: var(--font-xs); }
.settings__ok { margin: 0; color: var(--color-success); font-size: var(--font-xs); }
.settings__error { margin: 0; color: var(--color-danger); font-size: var(--font-xs); }
.settings__actions { display: flex; gap: var(--space-3); }
.settings__btn {
  border: none; border-radius: var(--radius-md); background: var(--color-primary); color: #fff;
  padding: var(--space-2) var(--space-5); font-size: var(--font-sm); font-weight: 600; cursor: pointer;
}
.settings__btn--ghost {
  background: var(--color-surface); border: 1px solid var(--color-border); color: var(--color-text-secondary);
}
.settings__result {
  padding: var(--space-3); border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-success) 10%, transparent); font-size: var(--font-sm);
}
.settings__result--bad { background: color-mix(in srgb, var(--color-danger) 10%, transparent); }
.settings__result p { margin: var(--space-1) 0 0; color: var(--color-text-secondary); font-size: var(--font-xs); }
.settings__caps { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.settings__cap {
  padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 500;
  background: var(--color-surface); color: var(--color-text-secondary); border: 1px solid var(--color-border);
}
.settings__cap.is-ok { color: var(--color-success); border-color: color-mix(in srgb, var(--color-success) 35%, transparent); }
.settings__cap.is-no { color: var(--color-text-tertiary); }
</style>
