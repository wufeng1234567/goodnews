import { ref } from 'vue'
import {
  deleteBookmarkByUrl,
  listBookmarkUrls,
  saveBookmark,
  type CreateBookmarkInput
} from '@/api/bookmarks'

const bookmarkedUrls = ref<Set<string>>(new Set())
const busyUrl = ref<string | null>(null)
let loaded = false
let loadingPromise: Promise<void> | null = null

function cleanUrlKey(raw: string): string {
  try {
    const parsed = new URL(raw.trim())
    parsed.hash = ''
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(?:utm_|fbclid|gclid|ref|spm|vd_source)/i.test(key)) {
        parsed.searchParams.delete(key)
      }
    }
    return parsed.toString()
  } catch {
    return raw.trim()
  }
}

export function useBookmarks() {
  async function ensureLoaded(force = false): Promise<void> {
    if (loaded && !force) return
    if (loadingPromise && !force) return loadingPromise
    loadingPromise = listBookmarkUrls()
      .then((res) => {
        const next = new Set<string>()
        for (const u of res.urls) {
          next.add(u)
          next.add(cleanUrlKey(u))
        }
        bookmarkedUrls.value = next
        loaded = true
      })
      .catch(() => undefined)
      .finally(() => {
        loadingPromise = null
      })
    return loadingPromise
  }

  function isBookmarked(url: string): boolean {
    if (!url) return false
    return bookmarkedUrls.value.has(url.trim()) || bookmarkedUrls.value.has(cleanUrlKey(url))
  }

  async function toggleBookmark(input: CreateBookmarkInput): Promise<boolean> {
    const key = cleanUrlKey(input.url)
    if (!key || busyUrl.value === key) return isBookmarked(input.url)
    busyUrl.value = key
    try {
      if (isBookmarked(input.url)) {
        await deleteBookmarkByUrl(input.url)
        const next = new Set(bookmarkedUrls.value)
        next.delete(input.url.trim())
        next.delete(key)
        bookmarkedUrls.value = next
        return false
      }
      const saved = await saveBookmark(input)
      const next = new Set(bookmarkedUrls.value)
      next.add(input.url.trim())
      next.add(key)
      next.add(saved.url)
      next.add(cleanUrlKey(saved.url))
      bookmarkedUrls.value = next
      return true
    } finally {
      busyUrl.value = null
    }
  }

  function markRemoved(url: string): void {
    const next = new Set(bookmarkedUrls.value)
    next.delete(url.trim())
    next.delete(cleanUrlKey(url))
    bookmarkedUrls.value = next
  }

  return {
    bookmarkedUrls,
    busyUrl,
    ensureLoaded,
    isBookmarked,
    toggleBookmark,
    markRemoved
  }
}
