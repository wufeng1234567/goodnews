import { apiFetch } from './client'

export type AvailableModelItem = {
  id: string
  label: string
  recommended?: boolean
  vision?: boolean
  webSearch?: boolean
  costTier?: 'flash' | 'standard' | 'high'
}

export type AvailableModelsResponse = {
  models: AvailableModelItem[]
  error?: string
}

export function listAvailableModels(baseUrl?: string): Promise<AvailableModelsResponse> {
  const qs = baseUrl?.trim() ? `?baseUrl=${encodeURIComponent(baseUrl.trim())}` : ''
  return apiFetch<AvailableModelsResponse>(`/models/available${qs}`)
}
