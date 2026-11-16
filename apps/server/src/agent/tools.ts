import { z } from 'zod'
import type { ApiError, ErrorCode } from '@goodnews/contracts'
import { ERROR_META, evaluationInputSchema } from '@goodnews/contracts'
import type { CommentService } from '../services/comments/service.js'
import type { HotService } from '../services/hot/service.js'
import type { ExportService } from '../services/export/service.js'
import type { ModelConfigService } from '../services/model-config/service.js'
import type { LlmClient } from '../services/llm/client.js'
import type { EvaluationRepository } from '../infra/db/repositories/evaluation-repository.js'
import type { ContentRepository } from '../infra/db/repositories/content-repository.js'
import { evaluate } from '../services/evaluation/engine.js'
import type { UiBlock } from './events.js'

export type ToolName =
  | 'collect_comments'
  | 'fetch_hot'
  | 'evaluate_content'
  | 'export_report'
  | 'history_query'
  | 'model_config'

export type ToolContext = {
  comments: CommentService
  hot: HotService
  exports: ExportService
  modelConfig: ModelConfigService
  evaluations: EvaluationRepository
  contents: ContentRepository
  llm?: LlmClient
  signal?: AbortSignal
}

export type ToolOutcome = {
  ok: boolean
  summary: string
  blocks: UiBlock[]
  error?: ApiError
}

export type ToolDefinition = {
  name: ToolName
  description: string
  schema: z.ZodType<unknown>
  execute: (args: unknown, ctx: ToolContext) => Promise<ToolOutcome>
}

function fail(code: ErrorCode, message: string): ToolOutcome {
  const meta = ERROR_META[code]
  return {
    ok: false,
    summary: message,
    blocks: [{ type: 'error', version: 1, payload: { code, message }, actions: [] }],
    error: {
      code,
      message,
      retryable: meta.retryable,
      suggestion: meta.suggestion,
      requestId: 'tool'
    }
  }
}

const collectSchema = z.object({
  url: z.string().min(5),
  maxComments: z.number().int().min(1).max(50_000).default(20),
  includeReplies: z.boolean().default(true)
})

const hotSchema = z.object({
  keyword: z.string().min(1).max(100),
  limit: z.number().int().min(1).max(50).default(10)
})

const evaluateSchema = evaluationInputSchema

const exportSchema = z.object({
  contentId: z.string().optional(),
  format: z.enum(['xlsx', 'md', 'txt']).default('md')
})

const historySchema = z.object({
  platform: z.string().optional(),
  q: z.string().optional(),
  limit: z.number().int().min(1).max(50).default(10)
})

const modelSchema = z.object({
  action: z.enum(['get', 'update']).default('get'),
  provider: z.enum(['openai', 'openai-compatible', 'deepseek']).optional(),
  baseUrl: z.string().url().optional(),
  model: z.string().min(1).optional(),
  apiKey: z.string().optional()
})

export const TOOLS: ToolDefinition[] = [
  {
    name: 'collect_comments',
    description: '粘贴 Bilibili / 抖音 / 小红书链接，自动识别平台并采集评论与楼中楼',
    schema: collectSchema,
    async execute(args, ctx) {
      const input = collectSchema.parse(args)
      try {
        const result = await ctx.comments.fetchPreview(
          input,
          ctx.signal ? ctx.signal : undefined,
          undefined
        )
        const rows = result.comments.slice(0, 50).map((comment) => ({
          id: comment.platformCommentId,
          text: comment.text,
          likes: comment.likeCount,
          replies: comment.replyCount
        }))
        const platformLabel =
          result.content.platform === 'bilibili'
            ? 'Bilibili'
            : result.content.platform === 'douyin'
              ? '抖音'
              : '小红书'
        const warningText = result.warnings.length > 0 ? `；提示：${result.warnings.join('、')}` : ''
        return {
          ok: true,
          summary: `已采集 ${platformLabel}「${result.content.title}」共 ${result.totalFetched} 条评论${warningText}`,
          blocks: [
            {
              type: 'comment_table',
              version: 1,
              payload: {
                contentId: result.localContentId,
                title: result.content.title,
                url: result.content.url,
                total: result.totalFetched,
                rows
              },
              actions: [
                { id: 'export_md', label: '导出 Markdown' },
                { id: 'evaluate', label: '评价这条内容' }
              ]
            }
          ]
        }
      } catch (error) {
        const code = (error as { code?: ErrorCode }).code ?? 'INTERNAL'
        return fail(code, error instanceof Error ? error.message : '采集失败')
      }
    }
  },
  {
    name: 'fetch_hot',
    description: '按关键词获取热点新闻',
    schema: hotSchema,
    async execute(args, ctx) {
      const input = hotSchema.parse(args)
      try {
        const result = await ctx.hot.fetch(input.keyword, input.limit)
        return {
          ok: true,
          summary: `找到 ${result.items.length} 条热点${
            result.warnings.includes('keyword_not_in_hot_board')
              ? '（当前热榜暂无该关键词，已返回实时热榜）'
              : ''
          }`,
          blocks: [
            {
              type: 'hot_list',
              version: 1,
              payload: { keyword: input.keyword, items: result.items, warnings: result.warnings },
              actions: []
            }
          ]
        }
      } catch (error) {
        const code = (error as { code?: ErrorCode }).code ?? 'NETWORK_TIMEOUT'
        return fail(code, error instanceof Error ? error.message : '热点获取失败')
      }
    }
  },
  {
    name: 'evaluate_content',
    description: '按六维信息质量标准评价内容',
    schema: evaluateSchema,
    async execute(args, ctx) {
      const input = evaluateSchema.parse(args)
      const result = evaluate(input)
      ctx.evaluations.save(result)
      return {
        ok: true,
        summary: result.summary,
        blocks: [
          {
            type: 'evaluation_card',
            version: 1,
            payload: { evaluation: result },
            actions: [
              { id: 'export_md', label: '导出 Markdown' },
              { id: 'export_xlsx', label: '导出 Excel' }
            ]
          }
        ]
      }
    }
  },
  {
    name: 'export_report',
    description: '导出评论或评价报告',
    schema: exportSchema,
    async execute(args, ctx) {
      const input = exportSchema.parse(args)
      const targetId = input.contentId ?? ctx.contents.listRecent(1)[0]?.id
      if (!targetId) {
        return fail('EMPTY_RESULT', '还没有可导出的采集结果，请先采集评论')
      }
      const id = ctx.exports.create({ targetType: 'content', targetId, format: input.format })
      return {
        ok: true,
        summary: `导出任务已创建（${input.format}）`,
        blocks: [
          {
            type: 'export_card',
            version: 1,
            payload: { exportId: id, format: input.format, status: 'queued' },
            actions: [{ id: 'download', label: '下载文件' }]
          }
        ]
      }
    }
  },
  {
    name: 'history_query',
    description: '查询历史评价记录',
    schema: historySchema,
    async execute(args, ctx) {
      const input = historySchema.parse(args)
      const result = ctx.evaluations.list({
        limit: input.limit,
        ...(input.platform ? { platform: input.platform } : {}),
        ...(input.q ? { q: input.q } : {})
      })
      return {
        ok: true,
        summary: `共 ${result.total} 条历史记录`,
        blocks: [
          {
            type: 'source_list',
            version: 1,
            payload: { title: '历史记录', total: result.total, items: result.items },
            actions: []
          }
        ]
      }
    }
  },
  {
    name: 'model_config',
    description: '查看或修改模型配置',
    schema: modelSchema,
    async execute(args, ctx) {
      const input = modelSchema.parse(args)
      if (input.action === 'update') {
        if (!input.provider || !input.baseUrl || !input.model) {
          return fail('INVALID_ARGUMENT', '修改模型需要 provider、baseUrl 与 model')
        }
        const saved = ctx.modelConfig.update({
          provider: input.provider,
          baseUrl: input.baseUrl,
          model: input.model,
          ...(input.apiKey ? { apiKey: input.apiKey } : {})
        })
        return {
          ok: true,
          summary: '模型配置已更新',
          blocks: [
            {
              type: 'answer',
              version: 1,
              payload: {
                text: `当前模型：${saved.provider} / ${saved.model}，Key ${saved.apiKeyMasked ?? '未配置'}`
              },
              actions: []
            }
          ]
        }
      }

      const config = ctx.modelConfig.getPublic()
      return {
        ok: true,
        summary: '当前模型配置',
        blocks: [
          {
            type: 'answer',
            version: 1,
            payload: {
              text: `模型：${config.provider} / ${config.model}\nBase URL：${config.baseUrl || '未配置'}\nKey：${config.apiKeyMasked ?? '未配置'}`
            },
            actions: []
          }
        ]
      }
    }
  }
]

export const TOOL_MAP = new Map(TOOLS.map((tool) => [tool.name, tool]))
