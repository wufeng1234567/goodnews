import type {
  ReadSourceComment,
  ReadSourceResult,
  ReadSourcesBatchResult,
  ReadXTweetResult
} from '@goodnews/contracts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { GoodNewsClient } from './client.js'
import {
  buildSourceCitation,
  currentServerTime,
  formatPublishedTimeFields,
  formatReadSourceItem
} from './formatters.js'
import { downloadImagesForSourceItem, validateSafeImageDir } from './media-download.js'

type RunSafeFn = (
  fn: () => Promise<unknown>
) => Promise<{
  isError?: boolean
  content: Array<{ type: 'text'; text: string }>
}>

const BATCH_MEDIA_CONCURRENCY = 2

async function attachDownloadedMedia<T extends Record<string, unknown>>(
  client: GoodNewsClient,
  formatted: T,
  rawItem: {
    ok: boolean
    images?: string[]
    comments?: ReadSourceComment[]
    linkedSources?: Array<{ images?: string[] }>
  },
  options: {
    downloadImages?: boolean
    imageDir?: string
    maxImages?: number
    filePrefix: string
  }
): Promise<T> {
  if (!options.downloadImages || !rawItem.ok) return formatted
  try {
    const mediaBundle = await downloadImagesForSourceItem(client, rawItem, {
      ...(options.imageDir ? { imageDir: options.imageDir } : {}),
      ...(options.maxImages !== undefined ? { maxImages: options.maxImages } : {}),
      filePrefix: options.filePrefix
    })
    return {
      ...formatted,
      ...(mediaBundle.localImages.length > 0 ? { localImages: mediaBundle.localImages } : {}),
      ...(mediaBundle.imageDownloadWarnings.length > 0
        ? { imageDownloadWarnings: mediaBundle.imageDownloadWarnings }
        : {})
    }
  } catch (err) {
    return {
      ...formatted,
      imageDownloadWarnings: [
        `图片批量落盘异常（正文与评论已完整保留）：${err instanceof Error ? err.message : String(err)}`
      ]
    }
  }
}

/** 注册一手源免登录深读工具（goodnews_read_x_tweet / goodnews_read_source），支持 1 跳外链核验与安全图片一步落盘。 */
export function registerReadSourceTools(
  server: McpServer,
  client: GoodNewsClient,
  runSafe: RunSafeFn
): void {
  server.registerTool(
    'goodnews_read_x_tweet',
    {
      description:
        '免登录深读单条 X / Twitter 推文详情：自动级联 FxEmbed -> VxTwitter -> Syndication 拉取完整展开正文（t.co 自动还原真实外链）、原图直链 images、最多 30 条结构化评论（含按含金量排序的作者追评与评论附图）、互动统计与 sourceCitation。支持可选 downloadImages=true + imageDir 经后端安全图床缓存一步落盘主帖与高信号评论附图，直接返回 localImages 路径供宿主读图与内联展示。',
      inputSchema: {
        url: z.string().url().describe('完整推文 URL（例如 https://x.com/user/status/123456）'),
        downloadImages: z
          .boolean()
          .optional()
          .describe('是否经后端安全代理缓存并落盘推文与评论附图，默认 false'),
        imageDir: z
          .string()
          .min(1)
          .max(500)
          .optional()
          .describe('downloadImages=true 时的绝对落盘目录（如当前会话 Artifact 目录）；不填则落盘至临时媒体目录'),
        maxImages: z
          .number()
          .int()
          .min(1)
          .max(12)
          .optional()
          .describe('downloadImages=true 时最多下载的图片张数（1~12，默认 8）')
      }
    },
    async (args) =>
      runSafe(async () => {
        const validatedDir =
          args.downloadImages && args.imageDir ? validateSafeImageDir(args.imageDir) : undefined
        const res = await client.requestJson<ReadXTweetResult>('POST', '/intel/read-x-tweet', {
          url: args.url
        })
        const nowMs = Date.now()
        const timeFields = formatPublishedTimeFields(res.publishedAt, nowMs)
        const author = res.author ? `@${res.author.replace(/^@+/, '')}` : null
        const formattedComments = (res.comments ?? []).slice(0, 30).map((c) => ({
          author: c.author,
          text: c.text,
          ...(c.score !== undefined ? { score: c.score } : {}),
          ...(c.url ? { url: c.url } : {}),
          ...(c.tag ? { tag: c.tag } : {}),
          ...(c.images && c.images.length > 0 ? { images: c.images } : {}),
          ...formatPublishedTimeFields(c.publishedAt, nowMs)
        }))
        const basePayload = {
          serverTime: currentServerTime(nowMs),
          platform: 'X (Twitter)',
          source: 'X · FxEmbed 深读',
          ...res,
          ...timeFields,
          ...(formattedComments.length > 0 ? { comments: formattedComments } : {}),
          sourceCitation: buildSourceCitation({
            platform: 'X (Twitter)',
            source: 'X · FxEmbed 深读',
            author,
            publishedTime: timeFields.publishedTime,
            nowMs
          })
        }
        return attachDownloadedMedia(client, basePayload, res, {
          downloadImages: args.downloadImages,
          imageDir: validatedDir,
          maxImages: args.maxImages,
          filePrefix: 'gn-x'
        })
      })
  )

  server.registerTool(
    'goodnews_read_source',
    {
      description:
        '通用免登录一手源深读工具（支持单条 url 或批量 urls 并发深读 1~6 条；自动识别 X 推文 / Reddit 帖子与画廊 / Hacker News / GitHub 仓库 README+Issue & PR 截图 / V2EX 主题与贴图 / Telegram 公开频道附图 / 任意公开网页）。支持可选 followLinks=true 对文中高信号外链执行严格 1 跳并发核验（linkedSources），以及 downloadImages=true + imageDir 经后端安全图床缓存一步落盘主帖/评论/外链截图返回 localImages 路径，附精确发布日期与三要素 sourceCitation，并自动沉淀进本地 FTS5 记忆库。',
      inputSchema: {
        url: z
          .string()
          .url()
          .optional()
          .describe('单条待深读的公开 HTTP/HTTPS 链接（支持 X / Reddit / HN / GitHub 仓库与 Issue & PR / V2EX / Telegram / 任意网页）'),
        urls: z
          .array(z.string().url())
          .min(1)
          .max(6)
          .optional()
          .describe('批量并发深读 1~6 条公开 HTTP/HTTPS 链接（一次调用取回多条原文、最高 30 楼评论与精确时间）'),
        followLinks: z
          .boolean()
          .optional()
          .describe('是否对正文/作者追评中提取出的高信号外链执行严格 1 跳并发深读核验，默认 false'),
        maxFollowLinks: z
          .number()
          .int()
          .min(1)
          .max(4)
          .optional()
          .describe('followLinks=true 时单条最多跟进的外链数（1~4，默认单条 3 / 批量 2）'),
        downloadImages: z
          .boolean()
          .optional()
          .describe('是否经后端安全代理缓存并落盘主帖及高信号评论附图，默认 false'),
        imageDir: z
          .string()
          .min(1)
          .max(500)
          .optional()
          .describe('downloadImages=true 时的绝对落盘目录（如当前会话 Artifact 目录）；不填则落盘至临时媒体目录'),
        maxImages: z
          .number()
          .int()
          .min(1)
          .max(12)
          .optional()
          .describe('downloadImages=true 时单条最多下载的图片张数（1~12，默认单条 8 / 批量 4）')
      }
    },
    async (args) =>
      runSafe(async () => {
        const validatedDir =
          args.downloadImages && args.imageDir ? validateSafeImageDir(args.imageDir) : undefined

        const merged: string[] = []
        if (args.urls && args.urls.length > 0) {
          for (const u of args.urls) {
            if (!merged.includes(u)) merged.push(u)
          }
        }
        if (args.url && !merged.includes(args.url)) {
          merged.unshift(args.url)
        }
        const targetUrls = merged.slice(0, 6)
        if (targetUrls.length === 0) {
          throw new Error('请至少提供 url 或 urls（1~6 条公开 HTTP/HTTPS 链接）')
        }

        const followOpts = {
          ...(args.followLinks !== undefined ? { followLinks: args.followLinks } : {}),
          ...(args.maxFollowLinks !== undefined
            ? {
                maxFollowLinks:
                  targetUrls.length > 1
                    ? Math.min(3, args.maxFollowLinks)
                    : args.maxFollowLinks
              }
            : {})
        }

        const nowMs = Date.now()
        if (targetUrls.length > 1) {
          const batch = await client.requestJson<ReadSourcesBatchResult>(
            'POST',
            '/intel/read-sources',
            { urls: targetUrls, ...followOpts }
          )
          const rawItems = batch.items ?? []
          const perItemMaxImages = args.maxImages ?? 4
          const items = new Array<ReturnType<typeof formatReadSourceItem>>(rawItems.length)
          let nextIdx = 0
          const worker = async (): Promise<void> => {
            while (nextIdx < rawItems.length) {
              const idx = nextIdx++
              const rawItem = rawItems[idx]!
              const formatted = formatReadSourceItem(rawItem, nowMs)
              items[idx] = await attachDownloadedMedia(client, formatted, rawItem, {
                downloadImages: args.downloadImages,
                imageDir: validatedDir,
                maxImages: perItemMaxImages,
                filePrefix: `gn-u${idx + 1}`
              })
            }
          }
          const workers = Math.min(BATCH_MEDIA_CONCURRENCY, rawItems.length)
          await Promise.all(Array.from({ length: workers }, () => worker()))
          return {
            serverTime: currentServerTime(nowMs),
            totalRequested: targetUrls.length,
            okCount: items.filter((item) => item.ok).length,
            items
          }
        }

        const res = await client.requestJson<ReadSourceResult>('POST', '/intel/read-source', {
          url: targetUrls[0]!,
          ...followOpts
        })
        const formatted = formatReadSourceItem(res, nowMs)
        const withMedia = await attachDownloadedMedia(client, formatted, res, {
          downloadImages: args.downloadImages,
          imageDir: validatedDir,
          maxImages: args.maxImages,
          filePrefix: 'gn'
        })
        return {
          serverTime: currentServerTime(nowMs),
          ...withMedia
        }
      })
  )
}
