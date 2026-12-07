import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseXCookieHeader, resolveXProfileDir } from '../src/services/credentials/x-cdp.js'
import { normalizeXTrendUrl, parseXGraphqlResponse } from '../src/services/hot/x-parser.js'

describe('x-parser', () => {
  it('normalizes twitter:// trend URLs into https://x.com URLs', () => {
    expect(normalizeXTrendUrl('twitter://trending/2128596264132423920', 'Senate Hearing')).toBe(
      'https://x.com/i/trending/2128596264132423920'
    )
    expect(
      normalizeXTrendUrl(
        'twitter://search/?query=%22Supreme+Court%22&src=trend_click&pc=true',
        'Supreme Court'
      )
    ).toBe('https://x.com/search?q=%22Supreme%20Court%22&src=trend_click')
    expect(normalizeXTrendUrl(null, 'OpenAI')).toBe(
      'https://x.com/search?q=OpenAI&src=trend_click'
    )
  })

  it('parses GenericTimelineById trends while filtering promoted ads', () => {
    const payload = {
      data: {
        timeline: {
          timeline: {
            instructions: [
              { type: 'TimelineClearCache' },
              {
                type: 'TimelineAddEntries',
                entries: [
                  {
                    entryId: 'promoted-trend-1',
                    content: {
                      entryType: 'TimelineTimelineItem',
                      itemContent: {
                        __typename: 'TimelineTrend',
                        name: 'Promo Ad',
                        promotedMetadata: { impressionId: 'imp-1' },
                        trend_url: { url: 'twitter://search/?query=Promo&src=promoted_trend_click' }
                      }
                    }
                  },
                  {
                    entryId: 'trend-module',
                    content: {
                      entryType: 'TimelineTimelineModule',
                      items: [
                        {
                          item: {
                            itemContent: {
                              __typename: 'TimelineTrend',
                              name: 'Ray Gunn',
                              trend_metadata: { meta_description: 'Promoted by Netflix' },
                              trend_url: {
                                url: 'twitter://search/?query=Ray+Gunn&src=promoted_trend_click'
                              }
                            }
                          }
                        },
                        {
                          item: {
                            itemContent: {
                              __typename: 'TimelineTrend',
                              name: 'NVIDIA CEO Senate Hearing',
                              trend_metadata: {
                                domain_context: '16 hours ago · News · 723K posts'
                              },
                              trend_url: { url: 'twitter://trending/2128596264132423920' }
                            }
                          }
                        }
                      ]
                    }
                  }
                ]
              }
            ]
          }
        }
      }
    }

    const items = parseXGraphqlResponse('GenericTimelineById', payload, {
      sourceId: 'src-x-news',
      sourceName: 'X Explore News',
      categoryHint: 'politics'
    })

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      sourceId: 'src-x-news',
      platform: 'x',
      categoryHint: 'politics',
      title: 'NVIDIA CEO Senate Hearing',
      url: 'https://x.com/i/trending/2128596264132423920',
      metrics: { postCount: '723K' }
    })
  })

  it('parses SearchTimeline tweets with user.core fallback, note_tweet, and filters zxx/promoted', () => {
    const payload = {
      data: {
        search_by_raw_query: {
          search_timeline: {
            timeline: {
              instructions: [
                {
                  type: 'TimelineAddEntries',
                  entries: [
                    {
                      entryId: 'tweet-zxx',
                      content: {
                        entryType: 'TimelineTimelineItem',
                        itemContent: {
                          itemType: 'TimelineTweet',
                          tweet_results: {
                            result: {
                              __typename: 'Tweet',
                              rest_id: '100',
                              core: {
                                user_results: {
                                  result: { core: { screen_name: 'ad_brand', name: 'Ad Brand' } }
                                }
                              },
                              legacy: {
                                full_text: 'https://t.co/onlylink',
                                lang: 'zxx',
                                favorite_count: 0
                              }
                            }
                          }
                        }
                      }
                    },
                    {
                      entryId: 'tweet-1',
                      content: {
                        entryType: 'TimelineTimelineItem',
                        itemContent: {
                          itemType: 'TimelineTweet',
                          tweet_results: {
                            result: {
                              __typename: 'Tweet',
                              rest_id: '2127828099622695164',
                              core: {
                                user_results: {
                                  result: {
                                    __typename: 'User',
                                    core: { screen_name: 'JeffBezos', name: 'Jeff Bezos' }
                                  }
                                }
                              },
                              views: { count: '29837329' },
                              note_tweet: {
                                note_tweet_results: {
                                  result: {
                                    text: 'Ergo is a new open model from Amazon. 1.1 trillion parameter MoE model.'
                                  }
                                }
                              },
                              legacy: {
                                created_at: 'Tue Dec 01 18:12:06 +0000 2026',
                                full_text: 'Ergo is a new open model...',
                                lang: 'en',
                                favorite_count: 169263,
                                retweet_count: 14257,
                                reply_count: 6268,
                                bookmark_count: 51287
                              }
                            }
                          }
                        }
                      }
                    },
                    {
                      entryId: 'tweet-vis-2',
                      content: {
                        entryType: 'TimelineTimelineItem',
                        itemContent: {
                          tweet_results: {
                            result: {
                              __typename: 'TweetWithVisibilityResults',
                              tweet: {
                                rest_id: '2128628644096688617',
                                core: {
                                  user_results: {
                                    result: {
                                      legacy: { screen_name: 'RoKhanna', name: 'Ro Khanna' }
                                    }
                                  }
                                },
                                legacy: {
                                  created_at: 'Thu Dec 03 23:13:11 +0000 2026',
                                  full_text: 'Hearing on AI chip export policy.',
                                  lang: 'en',
                                  favorite_count: 6911,
                                  retweet_count: 1785,
                                  reply_count: 2775
                                }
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

    const items = parseXGraphqlResponse('SearchTimeline', payload, {
      sourceId: 'src-x-ai',
      sourceName: 'X AI Search',
      categoryHint: 'ai'
    })

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      author: '@JeffBezos',
      url: 'https://x.com/JeffBezos/status/2127828099622695164',
      summary: 'Ergo is a new open model from Amazon. 1.1 trillion parameter MoE model.',
      lang: 'en',
      publishedAt: '2026-12-01T18:12:06.000Z',
      metrics: {
        likes: 169263,
        retweets: 14257,
        replies: 6268,
        bookmarks: 51287,
        views: 29837329
      }
    })
    expect(items[1]).toMatchObject({
      author: '@RoKhanna',
      url: 'https://x.com/RoKhanna/status/2128628644096688617'
    })
  })

  it('parses useStoryTopicQuery AiTrend and ignores ExploreSidebar noise', () => {
    const storyPayload = {
      data: {
        story_topic: {
          stories: {
            items: [
              {
                trend_results: {
                  result: {
                    __typename: 'AiTrend',
                    rest_id: '998877',
                    post_count: 42000,
                    core: {
                      name: 'OpenAI Releases Reasoning Benchmark',
                      category: 'Technology',
                      hook: 'Major update on evaluation suite',
                      created_at_ms: 1764850000000
                    }
                  }
                }
              }
            ]
          }
        }
      }
    }

    const items = parseXGraphqlResponse('useStoryTopicQuery', storyPayload, {
      sourceId: 'src-x-trending',
      sourceName: 'X Trending',
      categoryHint: 'other'
    })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      title: 'OpenAI Releases Reasoning Benchmark',
      url: 'https://x.com/i/trending/998877',
      metrics: { postCount: '42000' }
    })

    expect(
      parseXGraphqlResponse(
        'ExploreSidebar',
        { data: { explore_sidebar: { timeline: { instructions: [] } } } },
        { sourceId: 'src-x-ai', sourceName: 'X AI', categoryHint: 'ai' }
      )
    ).toEqual([])
  })

  it('resolves X profile dir as absolute path and parses cookie headers safely', () => {
    const base = mkdtempSync(join(tmpdir(), 'goodnews-x-prof-'))
    try {
      const resolved = resolveXProfileDir(join(base, 'data-dev'))
      expect(isAbsolute(resolved)).toBe(true)
      expect(resolved.endsWith(join('browser-profiles', 'x'))).toBe(true)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }

    const cookies = parseXCookieHeader('auth_token=demo-auth-cookie-val; ct0=demo-ct0-val; invalid; ct0=newer-ct0-val')
    expect(cookies).toHaveLength(2)
    expect(cookies.find((c) => c.name === 'auth_token')).toMatchObject({
      value: 'demo-auth-cookie-val',
      domain: '.x.com',
      httpOnly: true,
      secure: true
    })
    expect(cookies.find((c) => c.name === 'ct0')).toMatchObject({
      value: 'newer-ct0-val',
      domain: '.x.com',
      httpOnly: false
    })
  })
})
