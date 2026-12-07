import { apiFetch } from './client'

export type XFreeIndexProvider = 'none' | 'serper' | 'brave' | 'tavily' | 'searxng'

export type XSearchConfigPublic = {
  mode: 'zero_login'
  indexProvider: XFreeIndexProvider
  hasIndexApiKey: boolean
  indexApiKeyMasked: string | null
  searxngBaseUrl: string
  allowLocalCookieFallback: boolean
  updatedAt: string | null
}

export type XSearchConfigInput = {
  indexProvider?: XFreeIndexProvider
  indexApiKey?: string
  clearIndexApiKey?: boolean
  searxngBaseUrl?: string
  allowLocalCookieFallback?: boolean
}

export type XSearchTestResult = {
  ok: boolean
  message: string
  sampleCount?: number
}

export function getXSearchConfig(): Promise<XSearchConfigPublic> {
  return apiFetch<XSearchConfigPublic>('/x-search-config')
}

export function updateXSearchConfig(input: XSearchConfigInput): Promise<XSearchConfigPublic> {
  return apiFetch<XSearchConfigPublic>('/x-search-config', {
    method: 'PUT',
    body: JSON.stringify(input)
  })
}

export function testXSearchConfig(): Promise<XSearchTestResult> {
  return apiFetch<XSearchTestResult>('/x-search-config/test', {
    method: 'POST',
    body: JSON.stringify({})
  })
}
