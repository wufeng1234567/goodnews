import type { CommentInsightSnippet, CommentInsightsResult } from '@goodnews/contracts'

function truncateBriefQuote(text: string, maxLen = 140): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean
}

function escapeYaml(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')
}

function pct(part: number, total: number): string {
  return total > 0 ? `${Math.round((part / total) * 100)}%` : '0%'
}

export function buildMarkdownBrief(result: Omit<CommentInsightsResult, 'markdownBrief'>): string {
  const {
    source,
    stats,
    dimensions,
    topComplaints,
    topPraises,
    topicIdeas,
    faqItems,
    complianceReminders
  } = result
  const isDiscussion = source.scene === 'discussion'
  const dimRows =
    dimensions.length === 0
      ? [isDiscussion ? '- 暂无命中预设讨论维度的评论。' : '- 暂无命中预设消费维度的评论。']
      : [
          isDiscussion
            ? '| 维度 | 命中数 | 正向 | 质疑 | 疑问 | 代表原话 |'
            : '| 维度 | 命中数 | 夸赞 | 吐槽 | 疑问 | 代表原话 |',
          '| --- | ---: | ---: | ---: | ---: | --- |',
          ...dimensions.map((d) => {
            const q = d.sampleQuotes[0]?.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ') ?? '-'
            return `| ${d.label} | ${d.totalHits} | ${d.praiseCount} | ${d.complaintCount} | ${d.questionCount} | ${q} |`
          })
        ]

  const renderSnippets = (list: CommentInsightSnippet[], empty: string) =>
    list.length === 0
      ? [empty]
      : list.map((c) => {
          const meta = [c.author, c.ipLocation, `赞 ${c.likeCount}`].filter(Boolean).join(' · ')
          return `- ${truncateBriefQuote(c.text, 140)}（${meta}）`
        })

  return [
    '---',
    `title: "${escapeYaml(source.title)}"`,
    'type: comment-insights',
    `mode: ${source.mode}`,
    `platform: ${source.platform}`,
    `category: ${source.category}`,
    `scene: ${source.scene ?? 'commerce'}`,
    `product: "${escapeYaml(source.productName ?? source.title)}"`,
    `generated_at: "${result.generatedAt}"`,
    `effective_comments: ${stats.effectiveCount}`,
    `praise_count: ${stats.praiseCount}`,
    `complaint_count: ${stats.complaintCount}`,
    `question_count: ${stats.questionCount}`,
    '---',
    '',
    `# ${source.title} — ${isDiscussion ? '评论舆情洞察简报' : '评论口碑洞察简报'}`,
    '',
    '## 1. 数据概览',
    `- 来源模式：\`${source.mode}\` ｜ 平台：\`${source.platform}\` ｜ ${isDiscussion ? '分析场景：`通用讨论`' : `品类维度：\`${source.category}\``}`,
    ...(source.url ? [`- 来源链接：${source.url}`] : []),
    `- 样本统计：原始 **${stats.totalRaw}** 条 ｜ 有效 **${stats.effectiveCount}** 条 ｜ 自动折叠水评 **${stats.collapsedWaterCount}** 条`,
    `- 立场分布：${isDiscussion ? '正向认同' : '正向夸赞'} **${stats.praiseCount}**（${pct(stats.praiseCount, stats.effectiveCount)}）｜ ${isDiscussion ? '质疑吐槽' : '负面吐槽'} **${stats.complaintCount}**（${pct(stats.complaintCount, stats.effectiveCount)}）｜ 高频疑问 **${stats.questionCount}**（${pct(stats.questionCount, stats.effectiveCount)}）｜ ${isDiscussion ? '中性表达' : '中性描述'} **${stats.neutralCount}**`,
    '',
    `## 2. ${isDiscussion ? '讨论维度聚类' : '消费维度聚类'}`,
    ...dimRows,
    '',
    `## 3. ${isDiscussion ? '高频质疑与吐槽' : '高频负面吐槽（优先排雷）'}`,
    ...renderSnippets(topComplaints, isDiscussion ? '- 暂无明显质疑吐槽。' : '- 暂无明显负面吐槽。'),
    '',
    `## 4. ${isDiscussion ? '高频正向观点与认同' : '高频正向夸赞（核心卖点）'}`,
    ...renderSnippets(topPraises, isDiscussion ? '- 暂无明确正向认同。' : '- 暂无明确正向夸赞。'),
    '',
    `## 5. ${isDiscussion ? '延伸选题与讨论视角' : '自媒体宣推选题钩子'}`,
    ...topicIdeas.flatMap((idea, idx) => [
      `${idx + 1}. **【${idea.angle}】${idea.hookTitle}**`,
      `   - ${isDiscussion ? '关注焦点' : '针对痛点'}：${idea.targetPain}（证据线索：${idea.evidenceCount}）`
    ]),
    '',
    `## 6. ${isDiscussion ? '评论区高频提问' : '评论区高频 FAQ（建议置顶答疑）'}`,
    ...(faqItems.length === 0
      ? ['- 暂无高频提问。']
      : faqItems.flatMap((f) => [
          `- **Q：${f.question}**（提及 ${f.frequency} 次）`,
          `  > 原话参考：${f.sampleComment}`
        ])),
    '',
    ...(isDiscussion
      ? [
          '## 7. 讨论引用与表达提醒',
          '- 涉及事实陈述与公共议题时，建议同步核对原始出处与完整上下文，避免断章取义。'
        ]
      : [
          '## 7. 广告法与平台合规提醒',
          ...(complianceReminders.length === 0
            ? ['- 未检测到高风险违禁词，发布前请常规复核价格与功效措辞。']
            : complianceReminders.map((r) => `- ${r}`))
        ])
  ].join('\n')
}
