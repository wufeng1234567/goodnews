import { apiFetch } from './client'

export type BookmarkTag = '羊毛' | '工具' | '教程' | '避坑' | '其他'
export type BookmarkSourceType = 'search' | 'hot' | 'blogger' | 'domestic' | 'monitor' | 'manual'

export const BOOKMARK_TAGS: BookmarkTag[] = ['羊毛', '工具', '教程', '避坑', '其他']

export type BookmarkView = {
  id: string
  url: string
  title: string
  summary: string
  sourceName: string
  sourceType: BookmarkSourceType
  tag: BookmarkTag
  note: string
  createdAt: string
  updatedAt: string
}

export type CreateBookmarkInput = {
  url: string
  title: string
  summary?: string
  sourceName?: string
  sourceType?: BookmarkSourceType
  tag?: BookmarkTag
  note?: string
}

export function listBookmarks(params: { tag?: string; q?: string; limit?: number } = {}): Promise<{
  items: BookmarkView[]
}> {
  const qs = new URLSearchParams()
  if (params.tag?.trim() && params.tag !== '全部') qs.set('tag', params.tag.trim())
  if (params.q?.trim()) qs.set('q', params.q.trim())
  if (params.limit !== undefined) qs.set('limit', String(params.limit))
  const suffix = qs.toString()
  return apiFetch<{ items: BookmarkView[] }>(`/bookmarks${suffix ? `?${suffix}` : ''}`)
}

export function listBookmarkUrls(): Promise<{ urls: string[] }> {
  return apiFetch<{ urls: string[] }>('/bookmarks/urls')
}

export function saveBookmark(input: CreateBookmarkInput): Promise<BookmarkView> {
  return apiFetch<BookmarkView>('/bookmarks', {
    method: 'POST',
    body: JSON.stringify(input)
  })
}

export function updateBookmark(
  id: string,
  patch: { tag?: BookmarkTag; note?: string }
): Promise<BookmarkView> {
  return apiFetch<BookmarkView>(`/bookmarks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch)
  })
}

export function deleteBookmark(id: string): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(`/bookmarks/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  })
}

export function deleteBookmarkByUrl(url: string): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>('/bookmarks/by-url', {
    method: 'DELETE',
    body: JSON.stringify({ url })
  })
}
