<script setup lang="ts">
import { computed } from 'vue'
import CollapsibleCard from '@/components/CollapsibleCard.vue'
import type { XBloggerDigestView, XBloggerPostView } from '@/api/x-bloggers'
import type { UiBlock } from '@/types/agent'

const props = defineProps<{
  block: UiBlock
}>()

type DigestWithPosts = XBloggerDigestView & { posts?: XBloggerPostView[] }

const digest = computed<DigestWithPosts>(() => {
  const raw = (props.block.payload.digest ?? props.block.payload) as Partial<DigestWithPosts>
  return {
    id: raw.id ?? '',
    mode: raw.mode ?? 'tracked',
    timeRange: raw.timeRange ?? '7d',
    accountId: raw.accountId ?? null,
    groupName: raw.groupName ?? null,
    summary: raw.summary ?? '',
    highlights: Array.isArray(raw.highlights) ? raw.highlights : [],
    postCount: typeof raw.postCount === 'number' ? raw.postCount : 0,
    bloggerCount: typeof raw.bloggerCount === 'number' ? raw.bloggerCount : 0,
    createdAt: raw.createdAt ?? '',
    ...(Array.isArray(raw.posts) ? { posts: raw.posts } : {})
  }
})

const recentPosts = computed<XBloggerPostView[]>(() => {
  const list = props.block.payload.posts ?? digest.value.posts
  return Array.isArray(list) ? (list as XBloggerPostView[]).slice(0, 8) : []
})

function formatHandle(handle: string): string {
  return handle.startsWith('@') ? handle : `@${handle}`
}
</script>

<template>
  <CollapsibleCard
    :title="digest.mode === 'following' ? 'X 关注流汇总' : 'X 博主动态汇总'"
    :subtitle="`${digest.bloggerCount} 博主 · ${digest.postCount} 条推文`"
  >
    <div class="bd">
      <p v-if="digest.summary" class="bd__summary">{{ digest.summary }}</p>

      <ul v-if="digest.highlights.length > 0" class="bd__highlights">
        <li v-for="(h, idx) in digest.highlights" :key="idx" class="bd__hl">
          <div class="bd__hl-top">
            <span v-if="h.tag" class="bd__tag">{{ h.tag }}</span>
            <strong>{{ h.topic }}</strong>
            <span v-for="b in h.bloggers" :key="b" class="bd__blogger">{{ formatHandle(b) }}</span>
          </div>
          <p class="bd__hl-body">{{ h.summary }}</p>
          <div v-if="h.urls.length > 0" class="bd__links">
            <a v-for="(u, j) in h.urls" :key="u" :href="u" target="_blank" rel="noreferrer">
              原帖{{ h.urls.length > 1 ? j + 1 : '' }} ↗
            </a>
          </div>
        </li>
      </ul>

      <ul v-if="recentPosts.length > 0" class="bd__posts">
        <li v-for="post in recentPosts" :key="post.id || post.url">
          <span class="bd__post-author">@{{ post.bloggerHandle }}</span>
          <a :href="post.url" target="_blank" rel="noreferrer">{{ post.zhBrief || post.title }}</a>
        </li>
      </ul>
    </div>
  </CollapsibleCard>
</template>

<style scoped>
.bd { display: flex; flex-direction: column; gap: 10px; font-size: var(--font-sm); }
.bd__summary { margin: 0; line-height: 1.6; color: var(--color-text); }
.bd__highlights { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
.bd__hl {
  padding: 8px 10px; border-radius: 8px; background: var(--color-surface-alt);
  display: flex; flex-direction: column; gap: 4px;
}
.bd__hl-top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.bd__tag {
  padding: 1px 6px; border-radius: 4px; background: var(--color-primary-weak);
  color: var(--color-primary); font-size: 11px;
}
.bd__blogger {
  padding: 1px 6px; border-radius: 999px; background: var(--color-surface);
  color: var(--color-text-secondary); font-size: 11px;
}
.bd__hl-body { margin: 0; line-height: 1.5; color: var(--color-text-secondary); }
.bd__links { display: flex; flex-wrap: wrap; gap: 8px; font-size: 11.5px; }
.bd__links a { color: var(--color-primary); text-decoration: none; }
.bd__posts { margin: 0; padding-left: 16px; display: flex; flex-direction: column; gap: 4px; }
.bd__post-author { margin-right: 6px; font-size: 11.5px; font-weight: 500; color: var(--color-primary); }
.bd__posts a { color: var(--color-text); text-decoration: none; }
.bd__posts a:hover { color: var(--color-primary); text-decoration: underline; }
</style>
