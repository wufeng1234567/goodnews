import type { Router } from 'vue-router'

export const PENDING_CHAT_KEY = 'goodnews:chat:pending'

export type DeepDiveSource = {
  title: string
  summary?: string | null
  zhBrief?: string | null
  sourceName?: string | null
  url: string
}

export function formatItemForDeepDive(item: DeepDiveSource): string {
  const headline = (item.zhBrief || item.title).trim()
  const lines = [
    `请帮我深入研读并拆解这条信息（先直读原文链接并结合联网补充最新实操细节、限制条件与避坑）：`,
    `标题：${headline}`
  ]
  const rawTitle = item.title.trim()
  if (rawTitle && rawTitle !== headline) {
    lines.push(`原标题：${rawTitle}`)
  }
  if (item.sourceName?.trim()) {
    lines.push(`来源：${item.sourceName.trim()}`)
  }
  const summary = item.summary?.trim()
  if (summary && summary !== rawTitle && summary !== headline) {
    lines.push(`摘要：${summary.slice(0, 800)}`)
  }
  lines.push(`原文链接：${item.url}`)
  return lines.join('\n')
}

export async function openDeepDive(router: Router, item: DeepDiveSource): Promise<void> {
  sessionStorage.setItem(PENDING_CHAT_KEY, formatItemForDeepDive(item))
  await router.push({ path: '/', query: { run: '1' } })
}
