import { writeFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import type {
  StoredComment,
  StoredContent
} from '../../infra/db/repositories/content-repository.js'

export type ExportFormat = 'xlsx' | 'md' | 'txt'

function formatTime(value: string | null): string {
  return value ?? '未知'
}

function buildMarkdown(content: StoredContent, comments: StoredComment[]): string {
  const lines: string[] = [
    `# ${content.title}`,
    '',
    `- 平台：${content.platform}`,
    `- 作者：${content.author ?? '未知'}`,
    `- 原链接：${content.url}`,
    `- 发布时间：${formatTime(content.publishedAt)}`,
    `- 采集时间：${content.collectedAt}`,
    `- 评论数：${comments.length}`,
    '',
    '## 评论'
  ]

  const roots = comments.filter((comment) => comment.parentPlatformCommentId === null)
  const childrenOf = (id: string) =>
    comments.filter((comment) => comment.parentPlatformCommentId === id)

  const walk = (comment: StoredComment, depth: number): void => {
    lines.push(`${'  '.repeat(depth)}- [${comment.likeCount}] ${comment.text}`)
    for (const child of childrenOf(comment.platformCommentId)) walk(child, depth + 1)
  }

  for (const root of roots) walk(root, 0)
  return lines.join('\n')
}

function buildText(content: StoredContent, comments: StoredComment[]): string {
  const lines: string[] = [
    content.title,
    `平台：${content.platform}`,
    `作者：${content.author ?? '未知'}`,
    `原链接：${content.url}`,
    `发布时间：${formatTime(content.publishedAt)}`,
    `采集时间：${content.collectedAt}`,
    `评论数：${comments.length}`,
    ''
  ]

  const roots = comments.filter((comment) => comment.parentPlatformCommentId === null)
  const childrenOf = (id: string) =>
    comments.filter((comment) => comment.parentPlatformCommentId === id)
  const walk = (comment: StoredComment, depth: number): void => {
    lines.push(`${'  '.repeat(depth)}[${comment.likeCount}] ${comment.text}`)
    for (const child of childrenOf(comment.platformCommentId)) walk(child, depth + 1)
  }
  for (const root of roots) walk(root, 0)
  return lines.join('\n')
}

async function writeXlsx(
  filePath: string,
  content: StoredContent,
  comments: StoredComment[]
): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  const info = workbook.addWorksheet('内容信息')
  info.addRows([
    ['字段', '值'],
    ['平台', content.platform],
    ['标题', content.title],
    ['作者', content.author ?? '未知'],
    ['原链接', content.url],
    ['发布时间', formatTime(content.publishedAt)],
    ['采集时间', content.collectedAt],
    ['评论数', comments.length]
  ])

  const sheet = workbook.addWorksheet('评论')
  sheet.addRow([
    '序号',
    '层级',
    '父评论ID',
    '评论ID',
    '作者',
    '评论内容',
    '点赞',
    '回复数',
    '发布时间'
  ])
  comments.forEach((comment, index) => {
    sheet.addRow([
      index + 1,
      comment.depth,
      comment.parentPlatformCommentId ?? '',
      comment.platformCommentId,
      '',
      comment.text,
      comment.likeCount,
      comment.replyCount,
      formatTime(comment.publishedAt)
    ])
  })

  await workbook.xlsx.writeFile(filePath)
}

export async function writeExportFile(options: {
  format: ExportFormat
  filePath: string
  content: StoredContent
  comments: StoredComment[]
}): Promise<void> {
  if (options.format === 'xlsx') {
    await writeXlsx(options.filePath, options.content, options.comments)
    return
  }
  const body =
    options.format === 'md'
      ? buildMarkdown(options.content, options.comments)
      : buildText(options.content, options.comments)
  await writeFile(options.filePath, body, 'utf8')
}
