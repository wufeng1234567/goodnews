import { describe, expect, it } from 'vitest'
import { useImagePreview } from '../src/composables/useImagePreview'
import type { UploadedFile } from '../src/api/resources'

function imageFile(url: string): UploadedFile {
  return {
    id: 'f-1',
    name: 'shot.png',
    url,
    kind: 'image'
  } as UploadedFile
}

describe('useImagePreview', () => {
  it('starts closed with no source', () => {
    const { previewSrc, previewOpen } = useImagePreview()

    expect(previewOpen.value).toBe(false)
    expect(previewSrc.value).toBe('')
  })

  it('opens with the attachment url', () => {
    const { previewSrc, previewOpen, openPreview } = useImagePreview()

    openPreview(imageFile('/uploads/a.png'))

    expect(previewOpen.value).toBe(true)
    expect(previewSrc.value).toBe('/uploads/a.png')
  })

  it('closes and releases the source', () => {
    const { previewSrc, previewOpen, openPreview, closePreview } = useImagePreview()

    openPreview(imageFile('data:image/png;base64,AAAA'))
    closePreview()

    expect(previewOpen.value).toBe(false)
    expect(previewSrc.value).toBe('')
  })

  it('switches source when previewing another attachment', () => {
    const { previewSrc, openPreview } = useImagePreview()

    openPreview(imageFile('/uploads/a.png'))
    openPreview(imageFile('/uploads/b.png'))

    expect(previewSrc.value).toBe('/uploads/b.png')
  })
})