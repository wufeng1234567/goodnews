import { writeFile } from 'node:fs/promises'
import type { CommentAuthorMeta, ExportField, ExportFormat } from '@goodnews/contracts'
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
  const linkSuffix = fieldSet.has('authorUrl') && comment.authorUrl ? ` (${comment.authorUrl})` : ''
  return `${prefix}${body}${linkSuffix}`.trim()
}

function buildMarkdown(
  content: StoredContent,
  comments: StoredComment[],
  fields: ExportField[]
): string {
  const fieldSet = new Set(fields)
  const lines: string[] = [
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
    '## 评论'
  ]

  const presentIds = new Set(comments.map((c) => c.platformCommentId))
  const roots = comments.filter(
    (comment) => !comment.parentPlatformCommentId || !presentIds.has(comment.parentPlatformCommentId)
  )
  const childrenOf = (id: string) =>
    comments.filter((comment) => comment.parentPlatformCommentId === id)

  const visited = new Set<string>()
  const walk = (comment: StoredComment, depth: number): void => {
    if (visited.has(comment.platformCommentId)) return
    visited.add(comment.platformCommentId)
    lines.push(`${'  '.repeat(depth)}- ${buildTextLineMeta(comment, fieldSet)}`)
    for (const child of childrenOf(comment.platformCommentId)) walk(child, depth + 1)
  }

  for (const root of roots) walk(root, 0)
  return lines.join('\n')
}

function buildText(
  content: StoredContent,
  comments: StoredComment[],
  fields: ExportField[]
): string {
  const fieldSet = new Set(fields)
  const lines: string[] = [
    content.title,
    `记录ID：${content.id}`,
    `平台：${content.platform}`,
    `作者：${content.author ?? '未知'}${content.authorUid ? ` (UID: ${content.authorUid})` : ''}`,
    `原链接：${content.url}`,
    `发布时间：${formatTime(content.publishedAt)}`,
    `采集时间：${content.collectedAt}`,
    `评论数：${comments.length}`,
    ''
  ]

  const presentIds = new Set(comments.map((c) => c.platformCommentId))
  const roots = comments.filter(
    (comment) => !comment.parentPlatformCommentId || !presentIds.has(comment.parentPlatformCommentId)
  )
  const childrenOf = (id: string) =>
    comments.filter((comment) => comment.parentPlatformCommentId === id)

  const visited = new Set<string>()
  const walk = (comment: StoredComment, depth: number): void => {
    if (visited.has(comment.platformCommentId)) return
    visited.add(comment.platformCommentId)
    lines.push(`${'  '.repeat(depth)}${buildTextLineMeta(comment, fieldSet)}`)
    for (const child of childrenOf(comment.platformCommentId)) walk(child, depth + 1)
  }
  for (const root of roots) walk(root, 0)
  return lines.join('\n')
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '')
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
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

function buildJsonExport(
  content: StoredContent,
  comments: StoredComment[],
  fields: ExportField[]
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
    ['记录ID', content.id],
    ['平台', content.platform],
    ['标题', content.title],
    ['作者', content.author ?? '未知'],
    ['作者UID', content.authorUid ?? ''],
    ['原链接', content.url],
    ['发布时间', formatTime(content.publishedAt)],
    ['采集时间', content.collectedAt],
    ['导出评论数', comments.length]
  ])

  const sheet = workbook.addWorksheet('评论')
  sheet.addRow(['序号', ...fields.map((f) => FIELD_LABELS[f])])
  comments.forEach((comment, index) => {
    sheet.addRow([index + 1, ...fields.map((f) => extractFieldCell(comment, f))])
  })

  await workbook.xlsx.writeFile(filePath)
}

export async function writeExportFile(options: {
  format: ExportFormat
  filePath: string
  content: StoredContent
  comments: StoredComment[]
  fields?: ExportField[]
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
        ? buildJsonExport(options.content, options.comments, fields)
        : options.format === 'md'
          ? buildMarkdown(options.content, options.comments, fields)
          : buildText(options.content, options.comments, fields)
  await writeFile(options.filePath, body, 'utf8')
}
