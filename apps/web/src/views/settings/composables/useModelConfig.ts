import { ref } from 'vue'
import { listAvailableModels, type AvailableModelItem } from '@/api/models'
import {
  getModelConfig,
  saveModelConfig,
  testModelConfig,
  type ModelConfigPublic,
  type ModelTestResult
} from '@/api/resources'

export function useModelConfig() {
  const config = ref<ModelConfigPublic | null>(null)
  const availableModels = ref<AvailableModelItem[]>([])
  const modelsLoading = ref(false)
  const modelsError = ref<string | null>(null)
  const loading = ref(false)
  const saving = ref(false)
  const testing = ref(false)
  const error = ref<string | null>(null)
  const savedTip = ref<string | null>(null)
  const testResult = ref<ModelTestResult | null>(null)

  async function load() {
    loading.value = true
    error.value = null
    try {
      config.value = await getModelConfig()
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '读取配置失败'
    } finally {
      loading.value = false
    }
  }

  async function loadAvailableModels(baseUrl?: string) {
    modelsLoading.value = true
    modelsError.value = null
    try {
      const res = await listAvailableModels(baseUrl)
      availableModels.value = res.models
      if (res.error) modelsError.value = res.error
    } catch (cause) {
      availableModels.value = []
      modelsError.value = cause instanceof Error ? cause.message : '拉取模型列表失败'
    } finally {
      modelsLoading.value = false
    }
  }

  async function save(input: {
    provider: ModelConfigPublic['provider']
    baseUrl: string
    model: string
    apiKey?: string
  }) {
    saving.value = true
    error.value = null
    savedTip.value = null
    try {
      config.value = await saveModelConfig(input)
      savedTip.value = '已保存，立即生效'
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '保存失败'
    } finally {
      saving.value = false
    }
  }

  async function test() {
    testing.value = true
    testResult.value = null
    try {
      testResult.value = await testModelConfig()
    } catch (cause) {
      testResult.value = {
        ok: false,
        text: false,
        tools: false,
        vision: false,
        webSearch: false,
        message: cause instanceof Error ? cause.message : '测试失败'
      }
    } finally {
      testing.value = false
    }
  }

  return {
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
  }
}
