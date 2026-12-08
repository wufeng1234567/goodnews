<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useDelayedLoading } from '@/composables/useDelayedLoading'
import { useModelConfig } from './composables/useModelConfig'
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
  <div class="sm-stack">
    <div v-if="showLoading && !config" class="sm-card">读取中…</div>

    <form v-else class="sm-card" @submit.prevent="submit">
      <header class="sm-head">
        <div>
          <strong>大模型连接</strong>
          <p>配置本机数据库加密保存，支持一键探测工具、视觉与联网能力。</p>
        </div>
      </header>

      <div class="sm-row">
        <label for="provider">API 类型</label>
        <select id="provider" v-model="form.provider">
          <option v-for="item in providers" :key="item.value" :value="item.value">
            {{ item.label }}
          </option>
        </select>
      </div>

      <div class="sm-row">
        <label for="baseUrl">Base URL</label>
        <input id="baseUrl" v-model="form.baseUrl" placeholder="http://127.0.0.1:3425/v1" />
      </div>

      <div class="sm-row">
        <label for="model">模型名称</label>
        <div class="sm-model-box">
          <select v-if="hasModelDropdown" id="model" v-model="form.model">
            <option v-if="currentModelMissingFromList" :value="form.model">{{ form.model }}</option>
            <option v-for="item in availableModels" :key="item.id" :value="item.id">
              {{ modelOptionText(item) }}
            </option>
          </select>
          <input v-else id="model" v-model="form.model" placeholder="deepseek-flash" />
          <button
            type="button"
            class="sm-mini"
            :disabled="modelsLoading"
            title="从当前网关拉取可用模型列表"
            @click="loadAvailableModels(form.baseUrl)"
          >
            {{ modelsLoading ? '刷新…' : '刷新' }}
          </button>
          <button
            v-if="availableModels.length > 0"
            type="button"
            class="sm-mini"
            @click="manualModel = !manualModel"
          >
            {{ manualModel ? '选列表' : '手填' }}
          </button>
        </div>
      </div>

      <div class="sm-row">
        <label for="apiKey">API Key</label>
        <input
          id="apiKey"
          v-model="form.apiKey"
          type="password"
          :placeholder="config?.apiKeyMasked ?? '未配置'"
          autocomplete="off"
        />
      </div>

      <div class="sm-presets">
        <span>预设：</span>
        <button
          v-for="preset in presets"
          :key="preset.label"
          type="button"
          class="sm-chip"
          @click="applyPreset(preset)"
        >
          {{ preset.label }}
        </button>
        <span v-if="modelsError" class="sm-model-tip">{{ modelsError }}</span>
      </div>

      <p v-if="config" class="sm-meta">
        当前：{{ config.provider }} / {{ config.model }} · Key
        {{ config.apiKeyMasked ?? '未配置' }}
      </p>
      <p v-if="savedTip" class="sm-ok">{{ savedTip }}</p>
      <p v-if="error" class="sm-error">{{ error }}</p>

      <div class="sm-actions">
        <button type="submit" class="sm-btn sm-btn--primary" :disabled="saving">
          {{ saving ? '保存中…' : '保存' }}
        </button>
        <button
          type="button"
          class="sm-btn"
          :disabled="testing"
          @click="test"
        >
          {{ testing ? '探测中…' : '测试连接' }}
        </button>
      </div>

      <div
        v-if="testResult"
        class="sm-result"
        :class="{ 'is-bad': !testResult.ok }"
      >
        <strong>{{ testResult.ok ? '连接成功' : '连接失败' }}</strong>
        <p>{{ testResult.message }}</p>
        <div class="sm-caps">
          <span class="sm-cap" :class="testResult.text ? 'is-ok' : 'is-no'">
            文本：{{ testResult.text ? '可用' : '不可用' }}
          </span>
          <span class="sm-cap" :class="testResult.tools ? 'is-ok' : 'is-no'">
            工具：{{ testResult.tools ? '可用' : '不支持' }}
          </span>
          <span class="sm-cap" :class="testResult.vision ? 'is-ok' : 'is-no'">
            视觉：{{ testResult.vision ? '可用' : '不支持' }}
          </span>
          <span class="sm-cap" :class="testResult.webSearch ? 'is-ok' : 'is-no'">
            联网：{{ testResult.webSearch ? '原生可用' : '走检索链' }}
          </span>
        </div>
      </div>
    </form>

    <XSearchApiCard />
  </div>
</template>

<style scoped>
.sm-stack { display: flex; flex-direction: column; gap: 14px; }
.sm-card {
  display: flex; flex-direction: column; gap: 14px; padding: 18px 20px;
  border: 1px solid var(--os-border); border-radius: var(--os-radius); background: var(--gn-card);
}
.sm-head strong { font-size: 14.5px; color: var(--os-text); }
.sm-head p { margin: 3px 0 0; font-size: 12px; color: var(--os-text-3); }
.sm-row { display: grid; grid-template-columns: 112px 1fr; align-items: center; gap: 12px; }
.sm-row label { color: var(--os-text-2); font-size: 13px; }
.sm-row input,
.sm-row select {
  width: 100%; height: 34px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--os-bg); color: var(--os-text); font-size: 13px; outline: none;
}
.sm-model-box { display: flex; align-items: center; gap: 6px; min-width: 0; }
.sm-model-box select,
.sm-model-box input { flex: 1; min-width: 0; }
.sm-mini {
  flex: none; height: 32px; padding: 0 10px;
  border: 1px solid var(--os-border); border-radius: 7px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12px; cursor: pointer;
}
.sm-mini:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.sm-mini:disabled { opacity: 0.55; cursor: not-allowed; }
.sm-presets { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; color: var(--os-text-3); }
.sm-chip {
  border: 1px solid var(--os-border); border-radius: 999px; background: var(--os-bg);
  color: var(--os-text-2); padding: 4px 10px; font-size: 12px; cursor: pointer;
}
.sm-chip:hover { border-color: var(--os-primary); color: var(--os-primary); }
.sm-model-tip, .sm-meta { margin: 0; color: var(--os-text-3); font-size: 12px; }
.sm-ok { margin: 0; color: var(--os-success); font-size: 12px; }
.sm-error { margin: 0; color: var(--os-danger); font-size: 12px; }
.sm-actions { display: flex; gap: 10px; }
.sm-btn {
  height: 32px; padding: 0 16px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 13px; cursor: pointer;
}
.sm-btn--primary { border-color: transparent; background: var(--os-primary); color: #fff; font-weight: 500; }
.sm-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.sm-result {
  padding: 12px; border-radius: 9px;
  background: color-mix(in srgb, var(--os-success) 10%, transparent); font-size: 13px;
}
.sm-result.is-bad { background: color-mix(in srgb, var(--os-danger) 10%, transparent); }
.sm-result p { margin: 4px 0 0; color: var(--os-text-2); font-size: 12px; }
.sm-caps { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.sm-cap {
  padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 500;
  background: var(--gn-card); color: var(--os-text-2); border: 1px solid var(--os-border);
}
.sm-cap.is-ok { color: var(--os-success); border-color: color-mix(in srgb, var(--os-success) 35%, transparent); }
.sm-cap.is-no { color: var(--os-text-3); }
@media (max-width: 640px) {
  .sm-row { grid-template-columns: 1fr; gap: 6px; }
}
</style>
