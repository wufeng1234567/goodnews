<script setup lang="ts">
import { onMounted, reactive } from 'vue'
import { useModelConfig } from './composables/useModelConfig'
import PlatformAuthCard from './components/PlatformAuthCard.vue'
import type { ModelConfigPublic } from '@/api/resources'

const { config, loading, saving, testing, error, savedTip, testResult, load, save, test } =
  useModelConfig()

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
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat'
  }
]

function applyPreset(preset: (typeof presets)[number]) {
  form.provider = preset.provider
  form.baseUrl = preset.baseUrl
  form.model = preset.model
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
  }
})
</script>

<template>
  <section class="settings">
    <p class="settings__intro">配置保存在本机 SQLite，Key 加密存储，接口只返回掩码。</p>

    <div v-if="loading" class="settings__card">读取中…</div>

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
        <input id="model" v-model="form.model" placeholder="deepseek-flash" />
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
          {{ testing ? '测试中…' : '测试连接' }}
        </button>
      </div>

      <div
        v-if="testResult"
        class="settings__result"
        :class="{ 'settings__result--bad': !testResult.ok }"
      >
        <strong>{{ testResult.ok ? '连接成功' : '连接失败' }}</strong>
        <p>{{ testResult.message }}</p>
        <p>文本：{{ testResult.text ? '可用' : '不可用' }} · 工具：未探测 · 视觉：未探测</p>
      </div>
    </form>

    <PlatformAuthCard />

    <p class="settings__note">
      支持 OpenAI / OpenAI-compatible / DeepSeek。Responses、Anthropic、Gemini、System One
      暂未接入，选择后不会生效。
    </p>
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

.settings__intro {
  margin: 0 0 16px;
  color: var(--os-text-3);
  font-size: 13px;
}

.settings__header h1 {
  margin: 0;
  font-size: var(--font-2xl);
}

.settings__header p {
  margin: var(--space-2) 0 var(--space-6);
  color: var(--color-text-secondary);
  font-size: var(--font-sm);
}

.settings__card {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-6);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.settings__row {
  display: grid;
  grid-template-columns: 120px 1fr;
  align-items: center;
  gap: var(--space-3);
}

.settings__row label {
  color: var(--color-text-secondary);
  font-size: var(--font-sm);
}

.settings__row input,
.settings__row select {
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.settings__presets {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--font-xs);
  color: var(--color-text-tertiary);
}

.settings__chip {
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  padding: 4px 10px;
  font-size: var(--font-xs);
}

.settings__meta {
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.settings__ok {
  margin: 0;
  color: var(--color-success);
  font-size: var(--font-xs);
}

.settings__error {
  margin: 0;
  color: var(--color-danger);
  font-size: var(--font-xs);
}

.settings__actions {
  display: flex;
  gap: var(--space-3);
}

.settings__btn {
  border: none;
  border-radius: var(--radius-md);
  background: var(--color-primary);
  color: #fff;
  padding: var(--space-2) var(--space-5);
  font-size: var(--font-sm);
  font-weight: 600;
}

.settings__btn--ghost {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  color: var(--color-text-secondary);
}

.settings__result {
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-success) 10%, transparent);
  font-size: var(--font-sm);
}

.settings__result--bad {
  background: color-mix(in srgb, var(--color-danger) 10%, transparent);
}

.settings__result p {
  margin: var(--space-1) 0 0;
  color: var(--color-text-secondary);
  font-size: var(--font-xs);
}

.settings__note {
  margin-top: var(--space-4);
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}
</style>
