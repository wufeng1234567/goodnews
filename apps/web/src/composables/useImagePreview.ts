import { ref } from 'vue'
import type { UploadedFile } from '@/api/resources'

export function useImagePreview() {
  const previewSrc = ref('')
  const previewOpen = ref(false)

  function openPreview(item: UploadedFile): void {
    previewSrc.value = item.url
    previewOpen.value = true
  }

  function closePreview(): void {
    previewOpen.value = false
    previewSrc.value = ''
  }

  return { previewSrc, previewOpen, openPreview, closePreview }
}