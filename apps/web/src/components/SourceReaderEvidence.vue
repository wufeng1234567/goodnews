<script setup lang="ts">
import { ref, watch } from 'vue'
import {
  formatExactTime,
  safeHttpUrl,
  toMediaProxyUrl,
  type ReadSourceComment,
  type ReadSourceResult
} from '@/api/intel'

const props = defineProps<{
  result: ReadSourceResult
  followingLinks: boolean
}>()

const emit = defineEmits<{
  openUrl: [url: string, titleHint?: string]
  traceUrl: [url: string]
  followLinks: []
  previewImages: [images: string[], index: number]
}>()

const failedImages = ref<Set<string>>(new Set())

watch(
  () => props.result,
  () => {
    failedImages.value = new Set()
  }
)

function markImageFailed(url: string) {
  if (failedImages.value.has(url)) return
  const next = new Set(failedImages.value)
  next.add(url)
  failedImages.value = next
}

function commentTagLabel(comment: ReadSourceComment): string {
  if (comment.tag === 'hot_issue') return '[热门 Issue]'
  if (comment.tag === 'recent_issue') return '[最新 Issue]'
  if (comment.tag === 'author_reply') return '[作者回复]'
  if (comment.tag === 'thread') return '[串推]'
  return ''
}

function formatCommentScore(comment: ReadSourceComment): string {
  if (typeof comment.score !== 'number' || comment.score <= 0) return ''
  // GitHub 仓库 Issue 摘要文案已自带 "(N评论)"，避免重复显示
  if (comment.tag === 'hot_issue' || comment.tag === 'recent_issue') return ''
  if (props.result.kind === 'telegram') return `${comment.score.toLocaleString()} 浏览`
  return `${comment.score.toLocaleString()} 赞`
}

function formatCommentAuthor(author: string | null): string {
  const raw = author?.trim()
  if (!raw) return '匿名用户'
  if (props.result.kind === 'x' && !raw.startsWith('@')) return `@${raw}`
  return raw
}
</script>

<template>
  <section class="sr-content-sec">
    <div
      v-if="safeHttpUrl(result.parentUrl) || safeHttpUrl(result.quotedUrl)"
      class="sr-origin-bar"
    >
      <span v-if="safeHttpUrl(result.parentUrl)" class="sr-origin-chip">
        <span class="sr-origin-label">原父帖</span>
        <button
          type="button"
          class="sr-link-read"
          title="在当前抽屉深读原父帖"
          @click="emit('openUrl', result.parentUrl!, '原父帖')"
        >
          深读
        </button>
        <button
          type="button"
          class="sr-link-read sr-link-read--trace"
          title="从原父帖展开溯源"
          @click="emit('traceUrl', result.parentUrl!)"
        >
          溯源
        </button>
      </span>
      <span v-if="safeHttpUrl(result.quotedUrl)" class="sr-origin-chip">
        <span class="sr-origin-label">引用原帖</span>
        <button
          type="button"
          class="sr-link-read"
          title="在当前抽屉深读引用原帖"
          @click="emit('openUrl', result.quotedUrl!, '引用原帖')"
        >
          深读
        </button>
        <button
          type="button"
          class="sr-link-read sr-link-read--trace"
          title="从引用原帖展开溯源"
          @click="emit('traceUrl', result.quotedUrl!)"
        >
          溯源
        </button>
      </span>
    </div>

    <div v-if="result.content?.trim()" class="sr-content">{{ result.content }}</div>
    <p v-else class="sr-empty-inline">暂无独立正文</p>

    <div v-if="result.images && result.images.length > 0" class="sr-gallery">
      <button
        v-for="(imgUrl, imgIdx) in result.images"
        :key="imgUrl"
        type="button"
        class="sr-thumb-btn"
        title="放大查看原图"
        @click="emit('previewImages', result.images!, imgIdx)"
      >
        <img
          v-if="!failedImages.has(imgUrl)"
          :src="toMediaProxyUrl(imgUrl)"
          :alt="`附图 ${imgIdx + 1}`"
          class="sr-thumb"
          loading="lazy"
          @error="markImageFailed(imgUrl)"
        />
        <span v-else class="sr-thumb-fallback">图片暂不可用</span>
      </button>
    </div>

    <div v-if="result.links.length > 0" class="sr-links">
      <span v-for="lnk in result.links.slice(0, 8)" :key="lnk.url" class="sr-link-chip">
        <a
          v-if="safeHttpUrl(lnk.url)"
          :href="safeHttpUrl(lnk.url)"
          target="_blank"
          rel="noopener noreferrer"
          class="sr-ref-link"
          :title="lnk.url"
        >
          {{ lnk.text || '关联链接' }} ↗
        </a>
        <button
          v-if="safeHttpUrl(lnk.url)"
          type="button"
          class="sr-link-read"
          title="在抽屉内深读该外链"
          @click="emit('openUrl', lnk.url, lnk.text)"
        >
          深读
        </button>
      </span>
      <button
        v-if="!result.linkedSources?.length"
        type="button"
        class="sr-follow-btn"
        :disabled="followingLinks"
        title="并发核验前 3 个高信号外链"
        @click="emit('followLinks')"
      >
        {{ followingLinks ? '核验外链中…' : '深读外链' }}
      </button>
    </div>

    <section v-if="result.linkedSources && result.linkedSources.length > 0" class="sr-linked">
      <header class="sr-linked__head">
        <span>外链核验 ({{ result.linkedSources.length }})</span>
      </header>
      <ul class="sr-linked__list">
        <li v-for="ls in result.linkedSources" :key="ls.url" class="sr-linked__item">
          <div class="sr-linked__top">
            <span class="sr-linked__src">{{ ls.source || ls.platform }}</span>
            <span class="sr-comment__time">{{ formatExactTime(ls.publishedAt) }}</span>
            <button
              type="button"
              class="sr-micro-btn"
              title="在当前抽屉查看完整内容"
              @click="emit('openUrl', ls.url, ls.title ?? undefined)"
            >
              深读
            </button>
            <a
              v-if="safeHttpUrl(ls.url)"
              :href="safeHttpUrl(ls.url)"
              target="_blank"
              rel="noopener noreferrer"
              class="sr-comment__link"
            >
              打开 ↗
            </a>
          </div>
          <p v-if="ls.ok" class="sr-linked__title">{{ ls.title || ls.url }}</p>
          <p v-if="ls.ok && ls.content" class="sr-linked__snip">
            {{ ls.content.slice(0, 260) }}{{ ls.content.length > 260 ? '…' : '' }}
          </p>
          <div v-if="ls.ok && ls.images && ls.images.length > 0" class="sr-comment__imgs">
            <button
              v-for="(lImg, lImgIdx) in ls.images"
              :key="lImg"
              type="button"
              class="sr-thumb-btn sr-thumb-btn--sm"
              title="放大查看外链附图"
              @click="emit('previewImages', ls.images!, lImgIdx)"
            >
              <img
                v-if="!failedImages.has(lImg)"
                :src="toMediaProxyUrl(lImg)"
                :alt="`外链附图 ${lImgIdx + 1}`"
                class="sr-thumb"
                loading="lazy"
                @error="markImageFailed(lImg)"
              />
              <span v-else class="sr-thumb-fallback">图不可用</span>
            </button>
          </div>
          <p v-else-if="!ls.ok" class="sr-linked__err">{{ ls.error || '外链读取失败' }}</p>
        </li>
      </ul>
    </section>
  </section>

  <section v-if="result.comments.length > 0" class="sr-comments">
    <header class="sr-comments__head">
      <span>社区回复 / Issue ({{ result.comments.length }})</span>
      <span
        v-if="result.collapsedLowSignalCount && result.collapsedLowSignalCount > 0"
        class="sr-collapsed-badge"
      >
        已折叠 {{ result.collapsedLowSignalCount }} 条水评
      </span>
    </header>

    <ul class="sr-comments__list">
      <li v-for="(c, idx) in result.comments" :key="idx" class="sr-comment">
        <div class="sr-comment__top">
          <div class="sr-comment__who">
            <span v-if="commentTagLabel(c)" class="sr-comment__tag" :class="`is-${c.tag}`">
              {{ commentTagLabel(c) }}
            </span>
            <span v-if="c.stance === 'contradicts'" class="sr-stance is-contradicts">风险/反驳</span>
            <span v-else-if="c.stance === 'supports'" class="sr-stance is-supports">实证</span>
            <span class="sr-comment__author">{{ formatCommentAuthor(c.author) }}</span>
            <span v-if="formatCommentScore(c)" class="sr-comment__score">
              {{ formatCommentScore(c) }}
            </span>
            <span v-if="typeof c.replyCount === 'number' && c.replyCount > 0" class="sr-comment__score">
              {{ c.replyCount }} 回复
            </span>
            <span class="sr-comment__time">{{ formatExactTime(c.publishedAt) }}</span>
          </div>

          <div v-if="safeHttpUrl(c.url)" class="sr-comment__ops">
            <button
              type="button"
              class="sr-micro-btn"
              title="在当前抽屉深读该条目"
              @click="emit('openUrl', c.url!, c.text.slice(0, 80))"
            >
              深读
            </button>
            <button
              type="button"
              class="sr-micro-btn sr-micro-btn--trace"
              title="以该回复为起点展开溯源分支"
              @click="emit('traceUrl', c.url!)"
            >
              开分支
            </button>
            <a
              :href="safeHttpUrl(c.url)"
              target="_blank"
              rel="noopener noreferrer"
              class="sr-comment__link"
              title="打开该 Issue / 回复原链接"
            >
              原帖 ↗
            </a>
          </div>
        </div>

        <a
          v-if="safeHttpUrl(c.url)"
          :href="safeHttpUrl(c.url)"
          target="_blank"
          rel="noopener noreferrer"
          class="sr-comment__text sr-comment__text--link"
        >
          {{ c.text }}
        </a>
        <p v-else class="sr-comment__text">{{ c.text }}</p>

        <div v-if="c.links && c.links.length > 0" class="sr-comment__links">
          <span v-for="lnk in c.links.slice(0, 4)" :key="lnk.url" class="sr-link-chip">
            <a
              v-if="safeHttpUrl(lnk.url)"
              :href="safeHttpUrl(lnk.url)"
              target="_blank"
              rel="noopener noreferrer"
              class="sr-ref-link"
              :title="lnk.url"
            >
              {{ lnk.text || '关联外链' }} ↗
            </a>
            <button
              v-if="safeHttpUrl(lnk.url)"
              type="button"
              class="sr-link-read"
              title="在抽屉内深读该外链"
              @click="emit('openUrl', lnk.url, lnk.text)"
            >
              深读
            </button>
          </span>
        </div>

        <div v-if="c.images && c.images.length > 0" class="sr-comment__imgs">
          <button
            v-for="(cImg, cImgIdx) in c.images"
            :key="cImg"
            type="button"
            class="sr-thumb-btn sr-thumb-btn--sm"
            title="放大查看评论附图"
            @click="emit('previewImages', c.images!, cImgIdx)"
          >
            <img
              v-if="!failedImages.has(cImg)"
              :src="toMediaProxyUrl(cImg)"
              :alt="`评论附图 ${cImgIdx + 1}`"
              class="sr-thumb"
              loading="lazy"
              @error="markImageFailed(cImg)"
            />
            <span v-else class="sr-thumb-fallback">图不可用</span>
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.sr-content-sec { display: flex; flex-direction: column; gap: 10px; }
.sr-origin-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.sr-origin-chip {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 7px; border-radius: 7px; background: var(--os-bg-subtle); font-size: 11px;
}
.sr-origin-label { font-weight: 600; color: var(--os-text-2); }
.sr-content { white-space: pre-wrap; word-break: break-word; font-size: 13.5px; line-height: 1.66; color: var(--os-text); }
.sr-empty-inline { margin: 0; font-size: 12.5px; color: var(--os-text-4); }

.sr-gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 7px; }
.sr-thumb-btn {
  padding: 0; border: 1px solid var(--os-border-soft); border-radius: 8px;
  overflow: hidden; background: var(--os-bg-subtle); cursor: zoom-in; aspect-ratio: 4 / 3;
}
.sr-thumb-btn:hover { border-color: var(--os-primary); }
.sr-thumb-btn--sm { width: 84px; height: 64px; aspect-ratio: auto; }
.sr-thumb { width: 100%; height: 100%; object-fit: cover; display: block; }
.sr-thumb-fallback {
  display: flex; align-items: center; justify-content: center; width: 100%; height: 100%;
  font-size: 11px; color: var(--os-text-4); padding: 4px; text-align: center;
}

.sr-links { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.sr-link-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 6px 2px 8px; border-radius: 6px; background: var(--os-bg-subtle);
}
.sr-ref-link {
  color: var(--os-primary); font-size: 11.5px; text-decoration: none;
  max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sr-ref-link:hover { text-decoration: underline; }
.sr-link-read,
.sr-micro-btn {
  height: 20px; padding: 0 7px; border: 1px solid var(--os-border); border-radius: 5px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11px; cursor: pointer;
}
.sr-link-read { height: 18px; padding: 0 5px; font-size: 10.5px; border-radius: 4px; }
.sr-link-read:hover,
.sr-micro-btn:hover { border-color: var(--os-primary); color: var(--os-primary); }
.sr-link-read--trace,
.sr-micro-btn--trace {
  border-color: color-mix(in srgb, var(--os-primary) 35%, transparent);
  color: var(--os-primary);
}
.sr-link-read--trace:hover,
.sr-micro-btn--trace:hover { background: var(--gn-accent-soft); }
.sr-follow-btn {
  height: 24px; padding: 0 9px; border: 1px solid var(--os-border); border-radius: 6px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 11.5px; cursor: pointer; white-space: nowrap;
}
.sr-follow-btn:hover:not(:disabled) { border-color: var(--os-primary); color: var(--os-primary); }
.sr-follow-btn:disabled { opacity: 0.52; cursor: not-allowed; }

.sr-linked { display: flex; flex-direction: column; gap: 7px; padding-top: 4px; }
.sr-linked__head { font-size: 12px; font-weight: 600; color: var(--os-text-2); }
.sr-linked__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 7px; }
.sr-linked__item {
  padding: 8px 10px; border-radius: 8px; background: var(--os-bg-subtle);
  display: flex; flex-direction: column; gap: 4px;
}
.sr-linked__top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 11.5px; }
.sr-linked__src { font-weight: 600; color: var(--os-text-2); }
.sr-linked__title { margin: 0; font-size: 12.5px; font-weight: 600; color: var(--os-text); line-height: 1.4; }
.sr-linked__snip { margin: 0; font-size: 12px; color: var(--os-text-2); line-height: 1.5; word-break: break-word; }
.sr-linked__err { margin: 0; font-size: 12px; color: var(--os-danger); }

.sr-comments {
  display: flex; flex-direction: column; gap: 8px; padding-top: 6px; border-top: 1px solid var(--os-border-soft);
}
.sr-comments__head {
  position: sticky; top: -12px; z-index: 2; padding: 6px 0;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  background: var(--gn-card); font-size: 12px; font-weight: 600; color: var(--os-text-2);
}
.sr-collapsed-badge {
  padding: 1px 7px; border-radius: 999px; background: var(--os-bg-subtle);
  font-size: 10.5px; font-weight: 500; color: var(--os-text-3); font-variant-numeric: tabular-nums;
}
.sr-stance {
  padding: 1px 6px; border-radius: 4px; font-size: 10.5px; font-weight: 600; white-space: nowrap;
}
.sr-stance.is-contradicts { background: var(--dsw-static-red-50); color: var(--os-danger); }
.sr-stance.is-supports { background: var(--dsw-static-green-100); color: var(--os-success); }
.sr-comment__links { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; padding-top: 2px; }
.sr-comments__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.sr-comment {
  padding: 9px 11px; border-radius: 8px; background: var(--os-bg-subtle);
  display: flex; flex-direction: column; gap: 5px;
}
.sr-comment__top {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; font-size: 11.5px;
}
.sr-comment__who { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.sr-comment__tag {
  padding: 1px 6px; border-radius: 4px; font-size: 10.5px; font-weight: 600;
  background: var(--gn-accent-soft); color: var(--os-primary);
}
.sr-comment__tag.is-recent_issue,
.sr-comment__tag.is-author_reply,
.sr-comment__tag.is-thread { background: var(--dsw-static-green-100); color: var(--os-success); }
.sr-comment__author { font-weight: 600; color: var(--os-text-2); }
.sr-comment__score { color: var(--os-text-3); font-size: 11px; font-variant-numeric: tabular-nums; }
.sr-comment__time { color: var(--os-text-3); font-variant-numeric: tabular-nums; }
.sr-comment__ops { display: inline-flex; align-items: center; gap: 6px; }
.sr-comment__link { font-size: 11px; color: var(--os-primary); text-decoration: none; }
.sr-comment__link:hover { text-decoration: underline; }
.sr-comment__text {
  margin: 0; white-space: pre-wrap; word-break: break-word;
  font-size: 12.5px; line-height: 1.55; color: var(--os-text);
}
.sr-comment__text--link { text-decoration: none; }
.sr-comment__text--link:hover { color: var(--os-primary); }
.sr-comment__imgs { display: flex; flex-wrap: wrap; gap: 6px; padding-top: 2px; }
</style>
