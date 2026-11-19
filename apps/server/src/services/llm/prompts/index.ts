import { AGENT_SYSTEM_PROMPT } from './agent.js'
import { DIAGNOSIS_PARSE_PROMPT } from './diagnosis-parse.js'
import { DIAGNOSIS_SEARCH_PLAN_PROMPT } from './diagnosis-search-plan.js'
import { DIAGNOSIS_SUMMARY_PROMPT } from './diagnosis-summary.js'
import { REVIEWER_ATTRIBUTION_PROMPT } from './reviewer-attribution.js'
import { REVIEWER_EVIDENCE_PROMPT } from './reviewer-evidence.js'
import { REVIEWER_REDTEAM_PROMPT } from './reviewer-redteam.js'

export type PromptId =
  | 'agent.system'
  | 'diagnosis.parse'
  | 'diagnosis.summary'
  | 'diagnosis.search-plan'
  | 'reviewer.evidence'
  | 'reviewer.attribution'
  | 'reviewer.redteam'

export type PromptSpec = {
  id: PromptId
  version: `v${number}`
  role: 'system'
  temperature: number
  outputFormat: 'text' | 'json'
  body: string
}

export const PROMPT_IDS: readonly PromptId[] = [
  'agent.system',
  'diagnosis.parse',
  'diagnosis.summary',
  'diagnosis.search-plan',
  'reviewer.evidence',
  'reviewer.attribution',
  'reviewer.redteam'
]

export const PROMPTS: Record<PromptId, PromptSpec> = {
  'agent.system': {
    id: 'agent.system',
    version: 'v1',
    role: 'system',
    temperature: 0.3,
    outputFormat: 'text',
    body: AGENT_SYSTEM_PROMPT
  },
  'diagnosis.parse': {
    id: 'diagnosis.parse',
    version: 'v1',
    role: 'system',
    temperature: 0.3,
    outputFormat: 'json',
    body: DIAGNOSIS_PARSE_PROMPT
  },
  'diagnosis.summary': {
    id: 'diagnosis.summary',
    version: 'v1',
    role: 'system',
    temperature: 0.3,
    outputFormat: 'json',
    body: DIAGNOSIS_SUMMARY_PROMPT
  },
  'diagnosis.search-plan': {
    id: 'diagnosis.search-plan',
    version: 'v1',
    role: 'system',
    temperature: 0.2,
    outputFormat: 'json',
    body: DIAGNOSIS_SEARCH_PLAN_PROMPT
  },
  'reviewer.evidence': {
    id: 'reviewer.evidence',
    version: 'v1',
    role: 'system',
    temperature: 0.1,
    outputFormat: 'json',
    body: REVIEWER_EVIDENCE_PROMPT
  },
  'reviewer.attribution': {
    id: 'reviewer.attribution',
    version: 'v1',
    role: 'system',
    temperature: 0.1,
    outputFormat: 'json',
    body: REVIEWER_ATTRIBUTION_PROMPT
  },
  'reviewer.redteam': {
    id: 'reviewer.redteam',
    version: 'v1',
    role: 'system',
    temperature: 0.2,
    outputFormat: 'json',
    body: REVIEWER_REDTEAM_PROMPT
  }
}

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g

/** 渲染 `{{name}}` 占位符；缺变量直接抛错，避免把半截提示词发给模型。 */
export function fillTemplate(body: string, vars: Record<string, string> = {}): string {
  return body.replace(PLACEHOLDER, (_match, name: string) => {
    const value = vars[name]
    if (value === undefined) throw new Error(`Prompt template variable missing: ${name}`)
    return value
  })
}

export function getPrompt(id: PromptId): PromptSpec {
  if (!(id in PROMPTS)) throw new Error(`Unknown prompt id: ${id}`)
  return PROMPTS[id]
}

export function renderPrompt(id: PromptId, vars: Record<string, string> = {}): string {
  return fillTemplate(getPrompt(id).body, vars)
}

export { LANGUAGE_RULE } from './language-rule.js'