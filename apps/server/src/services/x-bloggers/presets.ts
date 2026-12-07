import { randomUUID } from 'node:crypto'
import type { Db } from '../../infra/db/connection.js'

export type CuratedXBloggerPreset = {
  handle: string
  displayName: string
  groupName: string
  bio: string
}

const CURATED_SEED_SETTING_KEY = 'x_bloggers_curated_v2'

/** 经 FxEmbed v2 实机连通验证的免费免登录重点关注博主推荐包。 */
export const CURATED_X_BLOGGERS: CuratedXBloggerPreset[] = [
  {
    handle: 'zhuxufng154415',
    displayName: 'BanXian',
    groupName: 'AI 羊毛',
    bio: 'AI 工具羊毛、订阅优惠与风控实测'
  },
  {
    handle: 'dotey',
    displayName: '宝玉',
    groupName: '中文 AI 干货',
    bio: '大模型与 AI 工程高质量中文译评与实践'
  },
  {
    handle: 'oran_ge',
    displayName: 'Orange',
    groupName: '中文 AI 干货',
    bio: 'AI 产品体验、工作流与一手评测'
  },
  {
    handle: 'waylybaye',
    displayName: 'Wayly',
    groupName: '中文 AI 干货',
    bio: '独立开发与海外 AI 工具速递'
  },
  {
    handle: 'OpenAI',
    displayName: 'OpenAI',
    groupName: '官方动态',
    bio: 'OpenAI 官方发布与套餐活动公告'
  },
  {
    handle: 'OpenAIDevs',
    displayName: 'OpenAI Developers',
    groupName: '官方动态',
    bio: 'OpenAI API、模型更新与开发者动态'
  },
  {
    handle: 'GeminiApp',
    displayName: 'Google Gemini',
    groupName: '官方动态',
    bio: 'Google Gemini 官方功能与学生/订阅活动'
  },
  {
    handle: 'GoogleDeepMind',
    displayName: 'Google DeepMind',
    groupName: '官方动态',
    bio: 'Gemini 模型与 DeepMind 研究发布'
  },
  {
    handle: 'claudeai',
    displayName: 'Claude',
    groupName: '官方动态',
    bio: 'Anthropic Claude 官方功能与更新'
  },
  {
    handle: 'AnthropicAI',
    displayName: 'Anthropic',
    groupName: '官方动态',
    bio: 'Anthropic 官方研究、模型发布与安全动态'
  },
  {
    handle: 'grok',
    displayName: 'Grok',
    groupName: '官方动态',
    bio: 'Grok 官方套餐、Grok Build 与模型更新'
  },
  {
    handle: 'OfficialLoganK',
    displayName: 'Logan Kilpatrick',
    groupName: '官方动态',
    bio: 'Google AI Studio / Gemini API 产品一手动态与免费层更新'
  },
  {
    handle: 'Alibaba_Qwen',
    displayName: 'Qwen',
    groupName: '官方动态',
    bio: '通义千问 Qwen 开源模型与生态发布'
  },
  {
    handle: 'deepseek_ai',
    displayName: 'DeepSeek',
    groupName: '官方动态',
    bio: 'DeepSeek 官方模型与 API 发布'
  },
  {
    handle: 'karpathy',
    displayName: 'Andrej Karpathy',
    groupName: 'AI 干货',
    bio: 'LLM 原理、开源工具与工程洞见'
  },
  {
    handle: 'sama',
    displayName: 'Sam Altman',
    groupName: 'AI 干货',
    bio: 'OpenAI 路线图与行业动态'
  },
  {
    handle: 'simonw',
    displayName: 'Simon Willison',
    groupName: '科技工具',
    bio: 'LLM CLI、开源生态与实用评测'
  },
  {
    handle: 'levelsio',
    displayName: 'Pieter Levels',
    groupName: '科技工具',
    bio: '独立产品、AI 变现与增长实践'
  },
  {
    handle: 'vercel',
    displayName: 'Vercel',
    groupName: '科技工具',
    bio: '前端、AI SDK 与云部署生态'
  },
  {
    handle: 'github',
    displayName: 'GitHub',
    groupName: '科技工具',
    bio: 'GitHub Copilot、开源工具与活动'
  }
]

/** 仅首次执行一次性导入推荐博主包；用户后续主动删除某博主后不会强制复活。 */
export function seedCuratedBloggersOnce(db: Db): number {
  const flag = db
    .prepare('SELECT value_json FROM settings WHERE key = ?')
    .get(CURATED_SEED_SETTING_KEY) as { value_json: string } | undefined
  if (flag) return 0

  const now = new Date().toISOString()
  let inserted = 0

  db.transaction(() => {
    const insertStmt = db.prepare(
      `INSERT OR IGNORE INTO x_bloggers (
         id, handle, display_name, bio, group_name, enabled, pinned, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    for (const preset of CURATED_X_BLOGGERS) {
      const pinned = preset.handle === 'zhuxufng154415' ? 1 : 0
      const res = insertStmt.run(
        randomUUID(),
        preset.handle,
        preset.displayName,
        preset.bio,
        preset.groupName,
        pinned,
        now,
        now
      )
      inserted += res.changes
    }
    db.prepare(
      `INSERT INTO settings (key, value_json, updated_at)
       VALUES (?, '"done"', ?)
       ON CONFLICT(key) DO NOTHING`
    ).run(CURATED_SEED_SETTING_KEY, now)
  })()

  return inserted
}
