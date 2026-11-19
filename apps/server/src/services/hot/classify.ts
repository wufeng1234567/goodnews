import type { LlmClient } from '../llm/client.js'
import { extractJson } from '../diagnosis/parser.js'
import type { HotItem } from './service.js'

function buildPrompt(topic: string): string {
  return `You classify live trending topics for a Chinese news tool.

Topic: ${topic}

You will receive a numbered list of trending headlines. Decide which headlines clearly belong to the topic.

Output JSON only, no explanation, no Markdown fences:
{"matches":[0,3,7]}

Rules:
- Include an item when its content clearly belongs to the topic, even if the headline never contains the topic word.
- For technology, science or finance topics, exclude politics, diplomacy, celebrity gossip and general social news unless the headline is directly about that field.
- Only include items you are reasonably confident about.
- Return {"matches":[]} when nothing fits.`
}

/**
 * 用 LLM 判断哪几条热榜内容属于某个主题。
 * 字面匹配失败时才有意义：标题不一定包含「科技」，但内容可能是科技新闻。
 * LLM 不可用或输出不可解析时返回 null，由调用方退回字面匹配。
 */
export async function semanticFilter(
  items: HotItem[],
  topic: string,
  llm: LlmClient,
  signal?: AbortSignal
): Promise<HotItem[] | null> {
  if (items.length === 0) return []
  if (!llm.hasApiKey()) return null

  const list = items
    .map((item, index) => `[${index}] ${item.title}${item.summary ? ` — ${item.summary}` : ''}`)
    .join('\n')

  try {
    const raw = await llm.complete(
      [
        { role: 'system', content: buildPrompt(topic) },
        { role: 'user', content: list }
      ],
      signal
    )

    const parsed = extractJson(raw) as { matches?: unknown } | null
    const matches = Array.isArray(parsed?.matches) ? parsed.matches : []

    const picked = matches
      .map((value) => Number(value))
      .filter((index) => Number.isInteger(index) && index >= 0 && index < items.length)

    return [...new Set(picked)].map((index) => items[index]!)
  } catch {
    return null
  }
}