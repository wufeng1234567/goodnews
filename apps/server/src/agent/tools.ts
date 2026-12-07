import { z } from 'zod'
import type { ApiError, DiagnosisReview, ErrorCode } from '@goodnews/contracts'
import { ERROR_META, evaluationInputSchema } from '@goodnews/contracts'
import type { CommentService } from '../services/comments/service.js'
import type { HotService } from '../services/hot/service.js'
import { filterHotItems } from '../services/hot/service.js'
import { semanticFilter } from '../services/hot/classify.js'
import type { GlobalHotService } from '../services/hot/global-service.js'
import { executeGlobalHotTool, globalHotToolSchema } from '../services/hot/global-tool.js'
import type { KeywordSearchService } from '../services/search/service.js'
import { executeKeywordSearchTool, keywordSearchToolSchema } from '../services/search/tool.js'
import type { XBloggerService } from '../services/x-bloggers/service.js'
import { executeXBloggersTool, xBloggersToolSchema } from '../services/x-bloggers/tool.js'
import type { ExportService } from '../services/export/service.js'
import type { ModelConfigService } from '../services/model-config/service.js'
import type { LlmClient } from '../services/llm/client.js'
import type { DiagnosisService } from '../services/diagnosis/service.js'
import { fetchWiki } from '../services/wiki/service.js'
import type { EvaluationRepository } from '../infra/db/repositories/evaluation-repository.js'
import type { ContentRepository } from '../infra/db/repositories/content-repository.js'
import type { LlmFunctionToolDefinition } from '../services/llm/client.js'
import { evaluate } from '../services/evaluation/engine.js'
import type { UiBlock } from './events.js'
import { LOCAL_WEB_TOOL_DEFINITIONS } from './local-web-tools.js'
import { zodToJsonSchema } from './schema.js'

export type ToolName =
  | 'collect_comments'
  | 'fetch_hot'
  | 'fetch_global_hot'
  | 'keyword_search'
  | 'x_bloggers_digest'
  | 'fetch_wiki'
  | 'evaluate_content'
  | 'export_report'
  | 'history_query'
  | 'recall_conversation'
  | 'list_session_files'
  | 'model_config'
  | 'analyze_information'
  | 'web_search'
  | 'read_webpage'

export type ToolContext = {
  comments: CommentService
  hot: HotService
  globalHot?: GlobalHotService
  keywordSearch?: KeywordSearchService
  xBloggers?: XBloggerService
  exports: ExportService
  modelConfig: ModelConfigService
  evaluations: EvaluationRepository
  contents: ContentRepository
  llm?: LlmClient
  diagnosis?: DiagnosisService
  /** 上传文件目录，用于把图片以 data URL 传给支持视觉的模型。 */
  dataDir?: string
  signal?: AbortSignal
  /** 工具内部进度回调，用于向前端推送「正在检索 3/7 个来源域」这类动态状态。 */
  onProgress?: (message: string) => void
  /** 专家审查逐位完成回调，用于流式展示。 */
  onReview?: (review: DiagnosisReview) => void
  /** 当前会话 id，供会话级工具使用。 */
  sessionId?: string
  /** 读取当前会话最近消息，由 AgentRuntime 注入。 */
  recall?: (limit: number) => Array<{ role: string; content: string; createdAt: string }>
  /** 读取当前会话上传的文件索引，由 AgentRuntime 注入。 */
  listFiles?: (limit: number) => Array<{
    id: string
    name: string
    kind: string
    source: string
    description: string | null
    createdAt: string
    url: string
  }>
  /** 用户本条消息是否在询问会话文件；false 时 list_session_files 拒绝执行。 */
  isSessionFilesRequest?: boolean
}

export type ToolOutcome = {
  ok: boolean
  summary: string
  blocks: UiBlock[]
  error?: ApiError
}

export type ToolDefinition = {
  name: ToolName
  label: string
  description: string
  schema: z.ZodTypeAny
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

const wikiSchema = z.object({
  keyword: z.string().min(1).max(100),
  sources: z.array(z.enum(['wikipedia', 'baidu'])).max(2).optional()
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

const recallSchema = z.object({
  limit: z.number().int().min(1).max(20).default(10)
})

const listFilesSchema = z.object({
  limit: z.number().int().min(1).max(50).default(20)
})

const modelSchema = z.object({
  action: z.enum(['get', 'update']).default('get'),
  provider: z.enum(['openai', 'openai-compatible', 'deepseek']).optional(),
  baseUrl: z.string().url().optional(),
  model: z.string().min(1).optional(),
  apiKey: z.string().optional()
})

const analyzeSchema = z.object({
  text: z.string().min(2).max(20_000),
  imageUrls: z.array(z.string().url()).max(4).optional()
})

export const TOOLS: ToolDefinition[] = [
  {
    name: 'collect_comments',
    label: '采集评论',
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
    label: '获取热点',
    description:
      '按主题查询今日头条/百度/B站实时热搜，按内容判断是否相关，不要求标题包含关键词；没有相关话题时直接说明，不要换词重试',
    schema: hotSchema,
    async execute(args, ctx) {
      const input = hotSchema.parse(args)
      try {
        // 先取多源全量榜单；字面匹配不到时，再用 LLM 按内容判断
        const board = await ctx.hot.fetch('', Math.max(input.limit * 4, 40))
        const literal = filterHotItems(board.items, input.keyword)
        let items = literal.items.slice(0, input.limit)
        let semantic = false

        if (items.length === 0 && ctx.llm) {
          const selected = await semanticFilter(board.items, input.keyword, ctx.llm, ctx.signal)
          if (selected && selected.length > 0) {
            items = selected.slice(0, input.limit)
            semantic = true
          }
        }

        const missed = items.length === 0
        const warnings = [...board.warnings]
        if (missed) warnings.push('keyword_not_in_hot_board')
        else if (semantic) warnings.push('semantic_match')

        return {
          ok: true,
          summary: missed
            ? `当前热搜没有与「${input.keyword}」相关的内容；不要换关键词重复查询，直接告诉用户热榜没有该话题`
            : semantic
              ? `热榜里有 ${items.length} 条属于「${input.keyword}」的话题（按内容判断，不要求标题含关键词）`
              : `找到 ${items.length} 条与「${input.keyword}」相关的热搜`,
          blocks: [
            {
              type: 'hot_list',
              version: 1,
              payload: { keyword: input.keyword, items, warnings },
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
    name: 'fetch_global_hot',
    label: '获取外网热点',
    description:
      '抓取并筛选 X (Twitter) 与外网权威源（HuggingFace/HN/TechCrunch/The Verge/BBC/Guardian）的 AI 大模型、科技与国际时政热点',
    schema: globalHotToolSchema,
    async execute(args, ctx) {
      if (!ctx.globalHot) return fail('CAPABILITY_UNAVAILABLE', '外网热点服务未启用')
      try {
        return await executeGlobalHotTool(args, ctx.globalHot, ctx.signal)
      } catch (error) {
        const code = (error as { code?: ErrorCode }).code ?? 'NETWORK_TIMEOUT'
        return fail(code, error instanceof Error ? error.message : '外网热点获取失败')
      }
    }
  },
  {
    name: 'keyword_search',
    label: '全网关键词搜索',
    description:
      '按任意关键词实时搜 X 推文、国内厂商新闻、中文攻略、GitHub 与 HN，自动扩词并提炼可实操方法清单（如改区低价订阅、学生免费认证、AI 优惠或国产大模型动态）',
    schema: keywordSearchToolSchema,
    async execute(args, ctx) {
      if (!ctx.keywordSearch) return fail('CAPABILITY_UNAVAILABLE', '全网关键词搜索未启用')
      try {
        return await executeKeywordSearchTool(args, ctx.keywordSearch, ctx.onProgress, ctx.signal)
      } catch (error) {
        const code = (error as { code?: ErrorCode }).code ?? 'NETWORK_TIMEOUT'
        return fail(code, error instanceof Error ? error.message : '关键词搜索失败')
      }
    }
  },
  {
    name: 'x_bloggers_digest',
    label: '汇总关注博主',
    description:
      '读取或抓取重点关注博主及个人 X 关注流近期动态，按场景预设（自动/羊毛优惠/新品发布/封号避坑）提炼结构化中文要点清单',
    schema: xBloggersToolSchema,
    async execute(args, ctx) {
      if (!ctx.xBloggers) return fail('CAPABILITY_UNAVAILABLE', '关注博主服务未启用')
      try {
        return await executeXBloggersTool(args, ctx.xBloggers, ctx.onProgress, ctx.signal)
      } catch (error) {
        const code = (error as { code?: ErrorCode }).code ?? 'NETWORK_TIMEOUT'
        return fail(code, error instanceof Error ? error.message : '关注博主汇总失败')
      }
    }
  },
  {
    name: 'fetch_wiki',
    label: '查询百科',
    description: '查询维基百科与百度百科的词条摘要，用于概念、人物、机构的基础背景；百科不是一手来源',
    schema: wikiSchema,
    async execute(args, ctx) {
      const input = wikiSchema.parse(args)
      const entries = await fetchWiki(input.keyword, {
        ...(input.sources ? { sources: input.sources } : {}),
        ...(ctx.signal ? { signal: ctx.signal } : {})
      })

      const okEntries = entries.filter((entry) => entry.status === 'ok')
      const labels = okEntries.map((entry) =>
        entry.source === 'wikipedia' ? '维基百科' : '百度百科'
      )

      return {
        ok: okEntries.length > 0,
        summary:
          okEntries.length > 0
            ? `已获取${labels.join('、')}的词条摘要，百科内容仅作背景参考`
            : '维基百科与百度百科均未返回可用摘要',
        blocks: [
          {
            type: 'wiki_card',
            version: 1,
            payload: { keyword: input.keyword, entries },
            actions: []
          }
        ]
      }
    }
  },
  {
    name: 'evaluate_content',
    label: '评价内容质量',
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
    label: '导出报告',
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
    label: '查询历史记录',
    description: '查询全站历史评价记录（跨会话）；不要用它回答“我刚才问了什么”，那类问题用 recall_conversation',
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
        summary: `全站历史记录共 ${result.total} 条`,
        blocks: [
          {
            type: 'source_list',
            version: 1,
            payload: { title: '全站历史记录', total: result.total, items: result.items },
            actions: []
          }
        ]
      }
    }
  },
  {
    name: 'recall_conversation',
    label: '回顾当前会话',
    description: '回顾当前会话最近的问答，用于回答“我刚才问了什么”；只返回本会话内容',
    schema: recallSchema,
    async execute(args, ctx) {
      const input = recallSchema.parse(args)
      const rows = ctx.recall?.(input.limit) ?? []

      const items = rows.map((row, index) => ({
        id: String(index),
        title: `${row.role === 'user' ? '我' : '助手'}：${row.content.slice(0, 80)}`,
        platform: '当前会话',
        createdAt: row.createdAt
      }))

      return {
        ok: true,
        summary: `当前会话共 ${items.length} 条消息`,
        blocks: [
          {
            type: 'source_list',
            version: 1,
            payload: { title: '当前会话记录', total: items.length, items },
            actions: []
          }
        ]
      }
    }
  },
  {
    name: 'list_session_files',
    label: '查看会话文件',
    description:
      '仅在用户明确询问本会话上传过哪些文件、或要求回看之前上传的图片/文档时调用；用户只是随消息附带文件时不要调用',
    schema: listFilesSchema,
    async execute(args, ctx) {
      if (ctx.isSessionFilesRequest === false) {
        return {
          ok: false,
          summary: '用户没有询问本会话文件，未执行',
          blocks: []
        }
      }

      const input = listFilesSchema.parse(args)
      const files = ctx.listFiles?.(input.limit) ?? []

      const items = files.map((file) => ({
        id: file.id,
        title: `${file.kind === 'image' ? '图片' : '文档'}：${file.name}`,
        platform: file.source.startsWith('document:') ? '文档内嵌' : '用户上传',
        createdAt: file.createdAt
      }))

      return {
        ok: true,
        summary: `当前会话共 ${items.length} 个文件`,
        blocks: [
          {
            type: 'source_list',
            version: 1,
            payload: { title: '当前会话文件', total: items.length, items },
            actions: []
          }
        ]
      }
    }
  },
  {
    name: 'model_config',
    label: '读取模型配置',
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
  },
  {
    name: 'analyze_information',
    label: '分析信息来源',
    description: '分析一条消息的原始出处与证据链，输出观点卡片、证据与专家审查',
    schema: analyzeSchema,
    async execute(args, ctx) {
      const input = analyzeSchema.parse(args)
      if (!ctx.diagnosis) return fail('CAPABILITY_UNAVAILABLE', '信息分析能力未启用')

      try {
        const card = await ctx.diagnosis.diagnose(input, {
          ...(ctx.onProgress ? { onProgress: ctx.onProgress } : {}),
          ...(ctx.onReview ? { onReview: ctx.onReview } : {}),
          ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {})
        })
        return {
          ok: true,
          summary: card.headline,
          blocks: [{ type: 'diagnosis_card', version: 1, payload: { card }, actions: [] }]
        }
      } catch (error) {
        return fail('INTERNAL', error instanceof Error ? error.message : '信息分析失败')
      }
    }
  },
  ...LOCAL_WEB_TOOL_DEFINITIONS
]

export const TOOL_MAP = new Map(TOOLS.map((tool) => [tool.name, tool]))
/** 把工具定义转成 OpenAI function calling 的 tools 参数。 */
export function toLlmTools(options?: {
  includeLocalWebTools?: boolean
  includeReadWebpage?: boolean
}): LlmFunctionToolDefinition[] {
  const includeLocalWebTools = options?.includeLocalWebTools ?? false
  const includeReadWebpage = options?.includeReadWebpage ?? false
  return TOOLS.filter((tool) => {
    if (tool.name === 'web_search') return includeLocalWebTools
    if (tool.name === 'read_webpage') return includeLocalWebTools || includeReadWebpage
    return true
  }).map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: zodToJsonSchema(tool.schema)
    }
  }))
}
