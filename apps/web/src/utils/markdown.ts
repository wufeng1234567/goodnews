import { marked } from 'marked'
import DOMPurify from 'dompurify'

marked.setOptions({
  breaks: true,
  gfm: true
})

/**
 * 外链统一新窗口打开，并补 rel 防止 reverse tabnabbing。
 * 非 http/https/mailto/相对路径的链接降级为 #，避免 javascript: 注入。
 */
marked.use({
  renderer: {
    link(token) {
      const href = token.href ?? ''
      const safeHref = /^(https?:|mailto:|\/|#)/i.test(href) ? href : '#'
      const title = token.title ? ` title="${String(token.title).replace(/"/g, '&quot;')}"` : ''
      return `<a href="${safeHref}"${title} target="_blank" rel="noopener noreferrer">${token.text}</a>`
    }
  }
})

const ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'em',
  'del',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'a',
  'img',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td'
]

const ALLOWED_ATTR = ['href', 'title', 'target', 'rel', 'src', 'alt', 'class', 'colspan', 'rowspan', 'align']

export function renderMarkdown(content: string): string {
  if (!content) return ''

  const html = marked.parse(content, { async: false }) as string

  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS: ['style', 'script', 'iframe', 'form', 'object', 'embed', 'input'],
    FORBID_ATTR: ['onerror', 'onclick', 'onload', 'onmouseover']
  })
}