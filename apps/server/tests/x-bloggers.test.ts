import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import type { Env } from '../src/config/env.js'
import { openDatabase, type Db } from '../src/infra/db/connection.js'
import type { LlmMessage } from '../src/services/llm/client.js'
import { SecretBox } from '../src/services/credentials/crypto.js'
import {
  extractXGraphqlErrorMessage,
  parseXBloggerTweets,
  parseXFollowingUsers
} from '../src/services/hot/x-parser.js'
import { planSteps } from '../src/agent/planner.js'
import { parseBloggerInput, XBloggerService } from '../src/services/x-bloggers/service.js'
import { summarizeBloggerPosts } from '../src/services/x-bloggers/summarizer.js'
import { executeXBloggersTool } from '../src/services/x-bloggers/tool.js'
import { XAccountService } from '../src/services/credentials/x-accounts.js'
import { XAccountScheduler } from '../src/services/credentials/x-scheduler.js'
import { PlatformCredentialService } from '../src/services/credentials/platform-credentials.js'

const ORIGIN = 'http://127.0.0.1:3000'

let app: FastifyInstance
let db: Db
let dataDir: string
let secretBox: SecretBox
let env: Env

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'goodnews-x-bloggers-'))
  db = openDatabase(':memory:')
  secretBox = new SecretBox(dataDir)
  env = {
    NODE_ENV: 'test',
    PORT: 3000,
    LOG_LEVEL: 'silent',
    DATA_DIR: dataDir,
    LLM_PROVIDER: 'deepseek',
    OPENAI_BASE_URL: 'https://api.deepseek.com',
    OPENAI_API_KEY: '',
    OPENAI_MODEL: 'deepseek-flash'
  }
  app = buildApp(env, { db, secretBox })
})

afterEach(async () => {
  await app.close()
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
})

describe('parseBloggerInput', () => {
  it('parses x.com/twitter.com URLs, @handles, deduplicates, and ignores reserved routes', () => {
    const parsed = parseBloggerInput(`
      BanXian https://x.com/zhuxufng154415
      https://twitter.com/OpenAI/status/123456
      @karpathy, @ZHUXUFNG154415
      https://x.com/explore
      https://x.com/home
      sama
    `)
    expect(parsed).toEqual([
      { handle: 'zhuxufng154415', displayName: 'BanXian' },
      { handle: 'OpenAI', displayName: null },
      { handle: 'karpathy', displayName: null },
      { handle: 'sama', displayName: null }
    ])
  })
})

describe('parseXFollowingUsers & parseXBloggerTweets', () => {
  it('parses Following GraphQL users across core and legacy schemas', () => {
    const payload = {
      data: {
        user: {
          result: {
            timeline: {
              timeline: {
                instructions: [
                  {
                    type: 'TimelineAddEntries',
                    entries: [
                      {
                        entryId: 'user-1',
                        content: {
                          itemContent: {
                            user_results: {
                              result: {
                                __typename: 'User',
                                rest_id: '101',
                                core: { screen_name: 'zhuxufng154415', name: 'BanXian' },
                                avatar: { image_url: 'https://pbs.twimg.com/a.jpg' },
                                legacy: { description: 'AI 羊毛 & 工具分享', followers_count: 1200 }
                              }
                            }
                          }
                        }
                      },
                      {
                        entryId: 'user-dup',
                        content: {
                          itemContent: {
                            user_results: {
                              result: {
                                __typename: 'User',
                                rest_id: '101',
                                legacy: { screen_name: 'ZHUXUFNG154415', name: 'BanXian' }
                              }
                            }
                          }
                        }
                      },
                      {
                        entryId: 'user-2',
                        content: {
                          itemContent: {
                            user_results: {
                              result: {
                                __typename: 'User',
                                rest_id: '102',
                                legacy: {
                                  screen_name: 'karpathy',
                                  name: 'Andrej Karpathy',
                                  description: 'Building Eureka',
                                  followers_count: 900000,
                                  profile_image_url_https: 'https://pbs.twimg.com/k.jpg'
                                }
                              }
                            }
                          }
                        }
                      }
                    ]
                  }
                ]
              }
            }
          }
        }
      }
    }

    const users = parseXFollowingUsers(payload)
    expect(users).toHaveLength(2)
    expect(users[0]).toMatchObject({
      handle: 'zhuxufng154415',
      displayName: 'BanXian',
      followersCount: 1200
    })
    expect(users[1]).toMatchObject({
      handle: 'karpathy',
      displayName: 'Andrej Karpathy'
    })
  })

  it('classifies original, quote, retweet, reply, and keeps self-threads', () => {
    const payload = {
      data: {
        home: {
          home_timeline_urt: {
            instructions: [
              {
                type: 'TimelineAddEntries',
                entries: [
                  {
                    entryId: 'tweet-orig',
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '1001',
                            core: {
                              user_results: {
                                result: {
                                  rest_id: 'u1',
                                  core: { screen_name: 'zhuxufng154415', name: 'BanXian' }
                                }
                              }
                            },
                            note_tweet: {
                              note_tweet_results: {
                                result: { text: '完整长推内容：Google AI Pro 学生认证最新实操指南' }
                              }
                            },
                            legacy: {
                              created_at: 'Thu Dec 04 10:00:00 +0000 2026',
                              full_text: '短版...',
                              lang: 'zh',
                              favorite_count: 28
                            }
                          }
                        }
                      }
                    }
                  },
                  {
                    entryId: 'tweet-self-thread',
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '1002',
                            core: {
                              user_results: {
                                result: {
                                  rest_id: 'u1',
                                  core: { screen_name: 'zhuxufng154415', name: 'BanXian' }
                                }
                              }
                            },
                            legacy: {
                              created_at: 'Thu Dec 04 10:05:00 +0000 2026',
                              full_text: '补充第二条自回复：记得关自动续费',
                              in_reply_to_status_id_str: '1001',
                              in_reply_to_user_id_str: 'u1',
                              lang: 'zh',
                              favorite_count: 10
                            }
                          }
                        }
                      }
                    }
                  },
                  {
                    entryId: 'tweet-quote',
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '1003',
                            core: {
                              user_results: {
                                result: {
                                  rest_id: 'u1',
                                  core: { screen_name: 'zhuxufng154415', name: 'BanXian' }
                                }
                              }
                            },
                            quoted_status_result: {
                              result: {
                                __typename: 'Tweet',
                                rest_id: '999',
                                core: {
                                  user_results: {
                                    result: { core: { screen_name: 'GoogleAI', name: 'Google AI' } }
                                  }
                                },
                                legacy: { full_text: 'New Gemini promo launched' }
                              }
                            },
                            legacy: {
                              created_at: 'Thu Dec 04 11:00:00 +0000 2026',
                              full_text: '官方刚确认这个活动继续有效',
                              lang: 'zh',
                              favorite_count: 15
                            }
                          }
                        }
                      }
                    }
                  },
                  {
                    entryId: 'tweet-rt',
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '1004',
                            core: {
                              user_results: {
                                result: {
                                  rest_id: 'u1',
                                  core: { screen_name: 'zhuxufng154415', name: 'BanXian' }
                                }
                              }
                            },
                            legacy: {
                              created_at: 'Thu Dec 04 12:00:00 +0000 2026',
                              full_text: 'RT @someone: pure retweet',
                              retweeted_status_result: { result: {} },
                              lang: 'en'
                            }
                          }
                        }
                      }
                    }
                  },
                  {
                    entryId: 'tweet-reply-other',
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '1005',
                            core: {
                              user_results: {
                                result: {
                                  rest_id: 'u1',
                                  core: { screen_name: 'zhuxufng154415', name: 'BanXian' }
                                }
                              }
                            },
                            legacy: {
                              created_at: 'Thu Dec 04 12:10:00 +0000 2026',
                              full_text: '@other good point',
                              in_reply_to_status_id_str: '888',
                              in_reply_to_user_id_str: 'u999',
                              lang: 'en'
                            }
                          }
                        }
                      }
                    }
                  }
                ]
              }
            ]
          }
        }
      }
    }

    const defaultFiltered = parseXBloggerTweets('HomeLatestTimeline', payload)
    expect(defaultFiltered.map((t) => [t.tweetId, t.postType])).toEqual([
      ['1001', 'original'],
      ['1002', 'original'],
      ['1003', 'quote']
    ])
    expect(defaultFiltered[0]?.summary).toContain('完整长推内容')
    expect(defaultFiltered[2]?.quotedText).toBe('@GoogleAI: New Gemini promo launched')

    const withAll = parseXBloggerTweets('HomeLatestTimeline', payload, {
      includeRetweets: true,
      includeReplies: true
    })
    expect(withAll.map((t) => t.postType)).toEqual([
      'original',
      'original',
      'quote',
      'retweet',
      'reply'
    ])
  })

  it('parses UserOriginalsTimeline profile tweets and detects SearchTimeline error messages', () => {
    const originalsPayload = {
      data: {
        user: {
          result: {
            __typename: 'User',
            timeline: {
              timeline: {
                instructions: [
                  {
                    type: 'TimelinePinEntry',
                    entry: {
                      entryId: 'tweet-pin-1',
                      content: {
                        entryType: 'TimelineTimelineItem',
                        itemContent: {
                          itemType: 'TimelineTweet',
                          tweet_results: {
                            result: {
                              __typename: 'Tweet',
                              rest_id: '20261205',
                              core: {
                                user_results: {
                                  result: { core: { screen_name: 'zhuxufng154415', name: 'BanXian' } }
                                }
                              },
                              legacy: {
                                created_at: 'Thu Dec 04 08:00:00 +0000 2026',
                                full_text: '置顶：AI 羊毛合集更新',
                                lang: 'zh',
                                favorite_count: 88
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                ]
              }
            }
          }
        }
      }
    }

    const parsed = parseXBloggerTweets('UserOriginalsTimeline', originalsPayload)
    expect(parsed).toHaveLength(1)
    expect(parsed[0]).toMatchObject({
      tweetId: '20261205',
      bloggerHandle: 'zhuxufng154415',
      bloggerName: 'BanXian',
      postType: 'original'
    })

    const errMsg = extractXGraphqlErrorMessage({
      errors: [{ message: 'InvalidArgument: ProductDisabled (LatestTabSrpDenySuspendedUsers)' }]
    })
    expect(errMsg).toContain('LatestTabSrpDenySuspendedUsers')
  })
})

describe('/api/v1/x/bloggers routes & persistence', () => {
  it('seeds @zhuxufng154415 once and handles CRUD + posts filtering without resurrection', async () => {
    const list1 = await app.inject({ method: 'GET', url: '/api/v1/x/bloggers' })
    expect(list1.statusCode).toBe(200)
    const seeded = list1.json().items
    expect(seeded).toHaveLength(1)
    expect(seeded[0]).toMatchObject({
      handle: 'zhuxufng154415',
      displayName: 'BanXian',
      groupName: 'AI 羊毛',
      pinned: true
    })

    // 批量添加与更新
    const added = await app.inject({
      method: 'POST',
      url: '/api/v1/x/bloggers',
      headers: { origin: ORIGIN },
      payload: {
        rawText: 'https://x.com/karpathy\n@zhuxufng154415',
        groupName: 'AI 干货'
      }
    })
    expect(added.statusCode).toBe(200)
    expect(added.json().added).toHaveLength(1)
    expect(added.json().skipped).toBe(1)

    const karpathyId = added.json().added[0].id as string
    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/v1/x/bloggers/${karpathyId}`,
      headers: { origin: ORIGIN },
      payload: { enabled: false, pinned: true }
    })
    expect(patched.statusCode).toBe(200)
    expect(patched.json().enabled).toBe(false)
    expect(patched.json().pinned).toBe(true)

    // 插入帖子并验证过滤与汇总接口（无 API Key 时生成规则兜底摘要并持久化历史）
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO x_blogger_posts (
         id, tweet_id, mode, source_account_id, blogger_handle, blogger_name,
         post_type, title, summary, zh_brief, url, url_hash,
         published_at, fetched_at, metrics_json, quoted_text, lang
       ) VALUES (?, ?, 'tracked', NULL, ?, ?, 'original', ?, ?, NULL, ?, ?, ?, ?, ?, NULL, 'zh')`
    ).run(
      'p1',
      '9001',
      'zhuxufng154415',
      'BanXian',
      'Google AI Pro 新活动测试',
      'Google AI Pro 新活动测试详情',
      'https://x.com/zhuxufng154415/status/9001',
      'hash9001',
      now,
      now,
      '{"likes":42}'
    )

    const postsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/x/bloggers/posts?mode=tracked&handle=zhuxufng154415'
    })
    expect(postsRes.statusCode).toBe(200)
    expect(postsRes.json().items).toHaveLength(1)

    const sumRes = await app.inject({
      method: 'POST',
      url: '/api/v1/x/bloggers/summarize',
      headers: { origin: ORIGIN },
      payload: { mode: 'tracked', timeRange: '7d' }
    })
    expect(sumRes.statusCode).toBe(200)
    const digestId = sumRes.json().digest.id as string
    expect(sumRes.json().digest.postCount).toBe(1)

    const histList = await app.inject({ method: 'GET', url: '/api/v1/x/bloggers/digests' })
    expect(histList.statusCode).toBe(200)
    expect(histList.json().items).toHaveLength(1)

    const delHist = await app.inject({
      method: 'DELETE',
      url: `/api/v1/x/bloggers/digests/${digestId}`,
      headers: { origin: ORIGIN }
    })
    expect(delHist.statusCode).toBe(200)
    expect(delHist.json().deleted).toBe(true)

    // 删除全部博主并重建 app 实例后，确认预置种子不会再次强行复活
    await app.inject({
      method: 'DELETE',
      url: `/api/v1/x/bloggers/${seeded[0].id}`,
      headers: { origin: ORIGIN }
    })
    await app.inject({
      method: 'DELETE',
      url: `/api/v1/x/bloggers/${karpathyId}`,
      headers: { origin: ORIGIN }
    })

    const app2 = buildApp(env, { db, secretBox })
    const listAfterDelete = await app2.inject({ method: 'GET', url: '/api/v1/x/bloggers' })
    expect(listAfterDelete.json().items).toHaveLength(0)
    await app2.close()
  })

  it('applies digestPreset instructions, executes x_bloggers_digest tool, and routes planner prompts', async () => {
    const promptsSeen: string[] = []
    const fakeLlm = {
      hasApiKey: () => true,
      async complete(messages: LlmMessage[]) {
        promptsSeen.push(typeof messages[0]?.content === 'string' ? messages[0].content : '')
        return JSON.stringify({
          summary: '共梳理 1 条 AI 羊毛与风控要点。',
          highlights: [
            {
              topic: 'Gemini 学生优惠',
              tag: '羊毛',
              summary: '确认教育邮箱可免费开通一年 Pro。',
              bloggers: ['@zhuxufng154415'],
              urls: ['https://x.com/zhuxufng154415/status/9101']
            }
          ]
        })
      }
    }

    const now = new Date().toISOString()
    const sumRes = await summarizeBloggerPosts(fakeLlm, {
      mode: 'tracked',
      timeRange: '7d',
      digestPreset: 'deals',
      customPrompt: '重点标记地区限制',
      accountId: null,
      groupName: 'AI 羊毛',
      posts: [
        {
          id: 't1',
          tweetId: '9101',
          mode: 'tracked',
          sourceAccountId: null,
          bloggerHandle: 'zhuxufng154415',
          bloggerName: 'BanXian',
          postType: 'original',
          title: 'Gemini Edu promo',
          summary: 'Gemini 免费学生认证攻略',
          zhBrief: null,
          url: 'https://x.com/zhuxufng154415/status/9101',
          publishedAt: now,
          fetchedAt: now,
          metrics: { likes: 25 },
          quotedText: null,
          lang: 'zh'
        }
      ]
    })
    expect(sumRes.digest.digestPreset).toBe('deals')
    expect(promptsSeen[0]).toContain('Preset Focus (DEALS)')
    expect(promptsSeen[0]).toContain('重点标记地区限制')

    // 插入 3 条缓存帖子，调用 x_bloggers_digest 对话工具直接生成卡片
    for (let i = 1; i <= 3; i += 1) {
      db.prepare(
        `INSERT INTO x_blogger_posts (
           id, tweet_id, mode, source_account_id, blogger_handle, blogger_name,
           post_type, title, summary, zh_brief, url, url_hash,
           published_at, fetched_at, metrics_json, quoted_text, lang
         ) VALUES (?, ?, 'tracked', NULL, ?, ?, 'original', ?, ?, NULL, ?, ?, ?, ?, ?, NULL, 'zh')`
      ).run(
        `bp-${i}`,
        `920${i}`,
        'zhuxufng154415',
        'BanXian',
        `测试推文 ${i}`,
        `AI 羊毛测试正文 ${i}`,
        `https://x.com/zhuxufng154415/status/920${i}`,
        `hash920${i}`,
        now,
        now,
        '{"likes":10}'
      )
    }

    const legacyCreds = new PlatformCredentialService(db, secretBox)
    const accounts = new XAccountService(db, secretBox, legacyCreds, dataDir)
    const scheduler = new XAccountScheduler(accounts)
    const service = new XBloggerService(db, accounts, scheduler, dataDir)
    const toolOut = await executeXBloggersTool(
      { mode: 'tracked', timeRange: '7d', digestPreset: 'pitfalls', refresh: false },
      service
    )
    expect(toolOut.ok).toBe(true)
    expect(toolOut.blocks[0]?.type).toBe('blogger_digest')
    expect((toolOut.blocks[0]?.payload.digest as { digestPreset?: string })?.digestPreset).toBe(
      'pitfalls'
    )

    expect(planSteps('看看我关注的重点博主最近发了什么 AI 羊毛')).toEqual(['x_bloggers_digest'])
    expect(planSteps('刷新我的关注流最新动态')).toEqual(['x_bloggers_digest'])
  })

  it('supports multi-token OR search ranked by matched term count in listPosts', () => {
    const legacyCreds = new PlatformCredentialService(db, secretBox)
    const accounts = new XAccountService(db, secretBox, legacyCreds, dataDir)
    const scheduler = new XAccountScheduler(accounts)
    const service = new XBloggerService(db, accounts, scheduler, dataDir)
    const now = new Date().toISOString()
    const earlier = new Date(Date.now() - 3_600_000).toISOString()

    const insert = db.prepare(
      `INSERT INTO x_blogger_posts (
         id, tweet_id, mode, source_account_id, blogger_handle, blogger_name,
         post_type, title, summary, zh_brief, url, url_hash,
         published_at, fetched_at, metrics_json, quoted_text, lang
       ) VALUES (?, ?, 'tracked', NULL, ?, ?, 'original', ?, ?, NULL, ?, ?, ?, ?, '{}', NULL, 'zh')`
    )
    insert.run(
      'p-single',
      '9501',
      'zhuxufng154415',
      'BanXian',
      '普通免费工具推荐',
      '一个免费命令行工具',
      'https://x.com/zhuxufng154415/status/9501',
      'hash9501',
      now,
      now
    )
    insert.run(
      'p-multi',
      '9502',
      'zhuxufng154415',
      'BanXian',
      '0 刀 Ultra 白嫖实测',
      'Gemini Ultra 免费白嫖与退款避坑',
      'https://x.com/zhuxufng154415/status/9502',
      'hash9502',
      earlier,
      earlier
    )
    insert.run(
      'p-unrelated',
      '9503',
      'simonw',
      'Simon',
      'SQLite WAL internals',
      'Notes on write-ahead logging',
      'https://x.com/simonw/status/9503',
      'hash9503',
      now,
      now
    )

    const matched = service.listPosts({
      mode: 'tracked',
      timeRange: '7d',
      q: '白嫖 免费 Ultra'
    })
    expect(matched.map((p) => p.tweetId)).toEqual(['9502', '9501'])
  })
})
