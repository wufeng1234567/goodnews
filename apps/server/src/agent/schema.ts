import type { ZodTypeAny } from 'zod'

type ZodCheck = { kind?: string; value?: number }

type ZodDef = {
  typeName?: string
  checks?: ZodCheck[]
  values?: string[]
  type?: ZodTypeAny
  schema?: ZodTypeAny
  innerType?: ZodTypeAny
  shape?: () => Record<string, ZodTypeAny>
  minLength?: { value?: number } | null
  maxLength?: { value?: number } | null
}

export type JsonSchema = Record<string, unknown>

function defOf(schema: ZodTypeAny): ZodDef {
  return (schema as unknown as { _def: ZodDef })._def
}

function isWrapped(schema: ZodTypeAny): boolean {
  const typeName = defOf(schema).typeName
  return typeName === 'ZodOptional' || typeName === 'ZodDefault' || typeName === 'ZodNullable'
}

function stringSchema(checks: ZodCheck[]): JsonSchema {
  const node: JsonSchema = { type: 'string' }
  for (const check of checks) {
    if (check.kind === 'min' && check.value !== undefined) node.minLength = check.value
    if (check.kind === 'max' && check.value !== undefined) node.maxLength = check.value
    if (check.kind === 'url') node.format = 'uri'
    if (check.kind === 'email') node.format = 'email'
  }
  return node
}

function numberSchema(checks: ZodCheck[]): JsonSchema {
  const node: JsonSchema = { type: 'number' }
  for (const check of checks) {
    if (check.kind === 'int') node.type = 'integer'
    if (check.kind === 'min' && check.value !== undefined) node.minimum = check.value
    if (check.kind === 'max' && check.value !== undefined) node.maximum = check.value
  }
  return node
}

/**
 * 把本仓库用到的 zod v3 schema 转成 OpenAI function calling 的 parameters。
 * 只覆盖工具实际使用的类型；未知类型返回空对象，让模型自由填参，最终仍由 zod 校验。
 */
export function zodToJsonSchema(schema: ZodTypeAny, depth = 0): JsonSchema {
  if (depth > 6) return {}

  const def = defOf(schema)

  switch (def.typeName) {
    case 'ZodString':
      return stringSchema(def.checks ?? [])
    case 'ZodNumber':
      return numberSchema(def.checks ?? [])
    case 'ZodBoolean':
      return { type: 'boolean' }
    case 'ZodEnum':
      return { type: 'string', enum: def.values ?? [] }
    case 'ZodLiteral':
      return { type: 'string', const: (def as unknown as { value?: unknown }).value }
    case 'ZodArray': {
      const node: JsonSchema = {
        type: 'array',
        items: def.type ? zodToJsonSchema(def.type, depth + 1) : {}
      }
      if (def.maxLength?.value !== undefined) node.maxItems = def.maxLength.value
      if (def.minLength?.value !== undefined) node.minItems = def.minLength.value
      return node
    }
    case 'ZodOptional':
    case 'ZodDefault':
    case 'ZodNullable':
      return def.innerType ? zodToJsonSchema(def.innerType, depth + 1) : {}
    case 'ZodEffects':
      return def.schema ? zodToJsonSchema(def.schema, depth + 1) : {}
    case 'ZodObject': {
      const shape = def.shape?.() ?? {}
      const properties: Record<string, JsonSchema> = {}
      const required: string[] = []

      for (const [key, value] of Object.entries(shape)) {
        properties[key] = zodToJsonSchema(value, depth + 1)
        if (!isWrapped(value)) required.push(key)
      }

      return {
        type: 'object',
        properties,
        ...(required.length > 0 ? { required } : {}),
        additionalProperties: false
      }
    }
    default:
      return {}
  }
}