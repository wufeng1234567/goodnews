import { writeFile } from 'node:fs/promises'
import type { CommentAuthorMeta, ExportField, ExportFilter, ExportFormat } from '@goodnews/contracts'
import ExcelJS from 'exceljs'
import type {
  StoredComment,
  StoredContent
} from '../../infra/db/repositories/content-repository.js'

export type { ExportFormat, ExportField }

export const DEFAULT_EXPORT_FIELDS: ExportField[] = [
  'depth',
  'authorName',
  'authorUid',
  'ipLocation',
  'authorMeta',
  'text',
  'likeCount',
  'replyCount',
  'publishedAt'
]

const FIELD_LABELS: Record<ExportField, string> = {
  depth: '层级',
  platformCommentId: '评论ID',
  parentPlatformCommentId: '父评论ID',
  authorName: '评论者昵称',
  authorUid: '用户UID',
  authorUrl: '用户主页',
  ipLocation: 'IP属地',
  authorMeta: '等级/规格标签',
  text: '评论内容',
  images: '评论图片',
  likeCount: '点赞数',
  replyCount: '回复数',
  publishedAt: '发布时间'
}

function formatTime(value: string | null): string {
  return value ?? '未知'
}

export function formatAuthorMetaLabel(meta: CommentAuthorMeta | undefined): string {
  if (!meta) return ''
  const parts: string[] = []
  if (meta.isUp) parts.push('UP主')
  if (meta.isAuthor) parts.push('作者')
  if (meta.isSellerReply) parts.push('商家回复')
  if (meta.isAppend) parts.push('追评')
  if (typeof meta.level === 'number') parts.push(`LV${meta.level}`)
  if (typeof meta.vipLabel === 'string' && meta.vipLabel) parts.push(meta.vipLabel)
  if (typeof meta.userLevel === 'string' && meta.userLevel) parts.push(meta.userLevel)
  if (meta.isPlus) parts.push('PLUS')
  if (typeof meta.sku === 'string' && meta.sku) parts.push(`规格:${meta.sku}`)
  if (typeof meta.label === 'string' && meta.label && !meta.isAuthor) parts.push(meta.label)
  if (typeof meta.uniqueId === 'string' && meta.uniqueId) parts.push(`号:${meta.uniqueId}`)
  return parts.join(' | ')
}

function resolveFields(fields?: ExportField[]): ExportField[] {
  const valid = (fields ?? []).filter((f): f is ExportField => f in FIELD_LABELS)
  return valid.length > 0 ? Array.from(new Set(valid)) : DEFAULT_EXPORT_FIELDS
}

function extractFieldCell(comment: StoredComment, field: ExportField): string | number {
  switch (field) {
    case 'depth':
      return comment.parentPlatformCommentId ? `楼中楼(L${comment.depth})` : `父评(L${comment.depth})`
    case 'platformCommentId':
      return comment.platformCommentId
    case 'parentPlatformCommentId':
      return comment.parentPlatformCommentId ?? ''
    case 'authorName':
      return comment.authorName ?? ''
    case 'authorUid':
      return comment.authorUid ?? ''
    case 'authorUrl':
      return comment.authorUrl ?? ''
    case 'ipLocation':
      return comment.ipLocation ?? ''
    case 'authorMeta':
      return formatAuthorMetaLabel(comment.authorMeta)
    case 'text':
      return comment.text
    case 'images':
      return (comment.images ?? []).join('\n')
    case 'likeCount':
      return comment.likeCount
    case 'replyCount':
      return comment.replyCount
    case 'publishedAt':
      return comment.publishedAt ?? ''
  }
}

function buildTextLineMeta(comment: StoredComment, fieldSet: Set<ExportField>): string {
  const tags: string[] = []
  if (fieldSet.has('authorName') && comment.authorName) tags.push(comment.authorName)
  if (fieldSet.has('authorUid') && comment.authorUid) tags.push(`UID:${comment.authorUid}`)
  if (fieldSet.has('ipLocation') && comment.ipLocation) tags.push(comment.ipLocation)
  if (fieldSet.has('authorMeta')) {
    const metaLabel = formatAuthorMetaLabel(comment.authorMeta)
    if (metaLabel) tags.push(metaLabel)
  }
  if (fieldSet.has('likeCount')) tags.push(`${comment.likeCount}赞`)
  if (fieldSet.has('replyCount') && comment.replyCount > 0) tags.push(`${comment.replyCount}评`)
  if (fieldSet.has('publishedAt') && comment.publishedAt) tags.push(comment.publishedAt.slice(0, 10))
  const prefix = tags.length > 0 ? `[${tags.join(' · ')}] ` : ''
  const body = fieldSet.has('text') ? comment.text : ''
  const imgSuffix = fieldSet.has('images') && comment.images.length > 0 ? ` [图片: ${comment.images.join(' ')}]` : ''
  const linkSuffix = fieldSet.has('authorUrl') && comment.authorUrl ? ` (${comment.authorUrl})` : ''
  return `${prefix}${body}${imgSuffix}${linkSuffix}`.trim()
}

const XLSX_MAX_CELL_CHARS = 32_767

function stripXmlControlChars(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code !== 0x7f)) {
      out += text[i]
    }
  }
  return out
}

function sanitizeXlsxCell(value: unknown): string | number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const clean = stripXmlControlChars(String(value ?? ''))
  return clean.length > XLSX_MAX_CELL_CHARS ? `${clean.slice(0, XLSX_MAX_CELL_CHARS - 1)}…` : clean
}

function buildCommentTreeLines(
  comments: StoredComment[],
  fieldSet: Set<ExportField>,
  markdown: boolean
): string[] {
  const presentIds = new Set(comments.map((c) => c.platformCommentId))
  const childrenByParent = new Map<string, StoredComment[]>()
  const roots: StoredComment[] = []

  for (const comment of comments) {
    const parentId = comment.parentPlatformCommentId
    if (!parentId || !presentIds.has(parentId)) {
      roots.push(comment)
      continue
    }
    const list = childrenByParent.get(parentId)
    if (list) list.push(comment)
    else childrenByParent.set(parentId, [comment])
  }

  const out: string[] = []
  const visited = new Set<string>()
  const walk = (comment: StoredComment, depth: number): void => {
    if (visited.has(comment.platformCommentId)) return
    visited.add(comment.platformCommentId)
    const indent = '  '.repeat(depth)
    const rendered = buildTextLineMeta(comment, fieldSet)
    const subLines = rendered.split(/\r?\n/)
    const firstPrefix = markdown ? `${indent}- ` : indent
    const contPrefix = markdown ? `${indent}  ` : indent
    subLines.forEach((part, idx) => {
      out.push(`${idx === 0 ? firstPrefix : contPrefix}${part}`)
    })
    for (const child of childrenByParent.get(comment.platformCommentId) ?? []) {
      walk(child, depth + 1)
    }
  }

  for (const root of roots) walk(root, 0)
  return out
}

function buildMarkdown(
  content: StoredContent,
  comments: StoredComment[],
  fields: ExportField[]
): string {
  const fieldSet = new Set(fields)
  return [
    `# ${content.title}`,
    '',
    `- 记录ID：\`${content.id}\``,
    `- 平台：${content.platform}`,
    `- 作者：${content.author ?? '未知'}${content.authorUid ? ` (UID: ${content.authorUid})` : ''}`,
    `- 原链接：${content.url}`,
    `- 发布时间：${formatTime(content.publishedAt)}`,
    `- 采集时间：${content.collectedAt}`,
    `- 评论数：${comments.length}`,
    '',
    '## 评论',
    ...buildCommentTreeLines(comments, fieldSet, true)
  ].join('\n')
}

function buildText(
  content: StoredContent,
  comments: StoredComment[],
  fields: ExportField[]
): string {
  const fieldSet = new Set(fields)
  return [
    content.title,
    `记录ID：${content.id}`,
    `平台：${content.platform}`,
    `作者：${content.author ?? '未知'}${content.authorUid ? ` (UID: ${content.authorUid})` : ''}`,
    `原链接：${content.url}`,
    `发布时间：${formatTime(content.publishedAt)}`,
    `采集时间：${content.collectedAt}`,
    `评论数：${comments.length}`,
    '',
    ...buildCommentTreeLines(comments, fieldSet, false)
  ].join('\n')
}

function escapeCsvCell(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  const clean = stripXmlControlChars(String(value ?? ''))
  // 防止 Excel / WPS 打开 CSV 时把 = / + / - / @ 开头的恶意文本当作公式执行
  const safe = /^[=+\-@\t\r]/.test(clean) ? `'${clean}` : clean
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

function buildCsv(comments: StoredComment[], fields: ExportField[]): string {
  const headers = ['序号', ...fields.map((f) => FIELD_LABELS[f])]
  const rows = [headers.map(escapeCsvCell).join(',')]
  comments.forEach((comment, index) => {
    const cells = [index + 1, ...fields.map((f) => extractFieldCell(comment, f))]
    rows.push(cells.map(escapeCsvCell).join(','))
  })
  // UTF-8 BOM 防止 Windows Excel 打开中文列乱码
  return `\uFEFF${rows.join('\r\n')}`
}

function hasActiveExportFilter(filter?: ExportFilter): boolean {
  if (!filter) return false
  return Boolean((filter.level && filter.level !== 'all') || filter.q?.trim() || filter.sort)
}

function buildJsonExport(
  content: StoredContent,
  comments: StoredComment[],
  fields: ExportField[],
  filter?: ExportFilter
): string {
  const fieldSet = new Set(fields)
  const rows = comments.map((c) => {
    const out: Record<string, unknown> = {}
    if (fieldSet.has('platformCommentId')) out.platformCommentId = c.platformCommentId
    if (fieldSet.has('parentPlatformCommentId')) out.parentPlatformCommentId = c.parentPlatformCommentId
    if (fieldSet.has('depth')) out.depth = c.depth
    if (fieldSet.has('authorName')) out.authorName = c.authorName
    if (fieldSet.has('authorUid')) out.authorUid = c.authorUid
    if (fieldSet.has('authorUrl')) out.authorUrl = c.authorUrl
    if (fieldSet.has('ipLocation')) out.ipLocation = c.ipLocation
    if (fieldSet.has('authorMeta')) out.authorMeta = c.authorMeta
    if (fieldSet.has('text')) out.text = c.text
    if (fieldSet.has('images')) out.images = c.images
    if (fieldSet.has('likeCount')) out.likeCount = c.likeCount
    if (fieldSet.has('replyCount')) out.replyCount = c.replyCount
    if (fieldSet.has('publishedAt')) out.publishedAt = c.publishedAt
    return out
  })
  return JSON.stringify(
    {
      recordId: content.id,
      exportedAt: new Date().toISOString(),
      content: {
        platform: content.platform,
        contentId: content.contentId,
        url: content.url,
        title: content.title,
        author: content.author,
        authorUid: content.authorUid,
        publishedAt: content.publishedAt,
        collectedAt: content.collectedAt
      },
      ...(hasActiveExportFilter(filter) ? { filter } : {}),
      total: rows.length,
      fields,
      comments: rows
    },
    null,
    2
  )
}

async function writeXlsx(
  filePath: string,
  content: StoredContent,
  comments: StoredComment[],
  fields: ExportField[]
): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  const info = workbook.addWorksheet('内容信息')
  info.addRows([
    ['字段', '值'],
    ['记录ID', sanitizeXlsxCell(content.id)],
    ['平台', sanitizeXlsxCell(content.platform)],
    ['标题', sanitizeXlsxCell(content.title)],
    ['作者', sanitizeXlsxCell(content.author ?? '未知')],
    ['作者UID', sanitizeXlsxCell(content.authorUid ?? '')],
    ['原链接', sanitizeXlsxCell(content.url)],
    ['发布时间', sanitizeXlsxCell(formatTime(content.publishedAt))],
    ['采集时间', sanitizeXlsxCell(content.collectedAt)],
    ['导出评论数', comments.length]
  ])

  const sheet = workbook.addWorksheet('评论')
  sheet.addRow(['序号', ...fields.map((f) => FIELD_LABELS[f])])
  comments.forEach((comment, index) => {
    sheet.addRow([index + 1, ...fields.map((f) => sanitizeXlsxCell(extractFieldCell(comment, f)))])
  })

  await workbook.xlsx.writeFile(filePath)
}

export async function writeExportFile(options: {
  format: ExportFormat
  filePath: string
  content: StoredContent
  comments: StoredComment[]
  fields?: ExportField[]
  filter?: ExportFilter
}): Promise<void> {
  const fields = resolveFields(options.fields)
  if (options.format === 'xlsx') {
    await writeXlsx(options.filePath, options.content, options.comments, fields)
    return
  }
  const body =
    options.format === 'csv'
      ? buildCsv(options.comments, fields)
      : options.format === 'json'
        ? buildJsonExport(options.content, options.comments, fields, options.filter)
        : options.format === 'md'
          ? buildMarkdown(options.content, options.comments, fields)
          : buildText(options.content, options.comments, fields)
  await writeFile(options.filePath, body, 'utf8')
}
