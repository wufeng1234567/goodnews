<script setup lang="ts">
import EmptyState from '@/components/EmptyState.vue'
import { useCollect } from './composables/useCollect'

const {
  url,
  maxComments,
  includeReplies,
  loading,
  error,
  result,
  exportTip,
  job,
  jobRunning,
  tableRows,
  collect,
  collectAll,
  stopJob,
  exportAs
} = useCollect()

const WARNING_TEXT: Record<string, string> = {
  douyin_detail_unavailable: '抖音详情接口未启用，标题为分享页尽力获取结果',
  douyin_replies_need_login: '抖音楼中楼需要登录态，本次仅采集一级评论',
  douyin_replies_failed: '部分抖音楼中楼采集失败',
  xiaohongshu_detail_unavailable: '未捕获到小红书笔记详情，标题为占位',
  xiaohongshu_sub_comments_blocked:
    '小红书子评论接口触发风控（错误码 300013），本次仅保留已加载的楼中楼，请稍后降低频率重试',
  xiaohongshu_replies_partial: '小红书部分楼中楼未展开（页面未加载完）',
  xiaohongshu_truncated: '已达到评论数量上限',
  xiaohongshu_comments_empty: '未捕获到评论，可能该笔记已关闭评论'
}

function warningText(key: string): string {
  return WARNING_TEXT[key] ?? key
}
</script>

<template>
  <section class="collect">
    <p class="collect__intro">
      粘贴 Bilibili / 抖音 / 小红书链接即可，平台会自动识别并抓取内容与评论；也支持直接粘贴分享文案。
    </p>

    <form class="collect__form" @submit.prevent="collect">
      <label class="collect__field">
        <span>内容链接 / 分享文案</span>
        <input
          v-model="url"
          placeholder="https://www.bilibili.com/video/BV... 或完整分享文案"
          aria-label="内容链接"
        />
      </label>

      <label class="collect__field collect__field--short">
        <span>评论数量</span>
        <input
          v-model.number="maxComments"
          type="number"
          min="1"
          max="50000"
          :disabled="jobRunning"
        />
      </label>

      <label class="collect__check">
        <input v-model="includeReplies" type="checkbox" :disabled="jobRunning" />
        <span>包含楼中楼</span>
      </label>

      <button type="submit" class="collect__submit" :disabled="loading || jobRunning">
        {{ loading && !jobRunning ? '采集中…' : '开始采集' }}
      </button>

      <button
        type="button"
        class="collect__submit collect__submit--ghost"
        :disabled="loading || jobRunning"
        @click="collectAll"
      >
        {{ jobRunning ? '全量采集中…' : '获取全部评论' }}
      </button>
    </form>

    <p class="collect__hint">
      Bilibili 可直接使用；抖音一级评论可用、楼中楼需要登录态；小红书需要先登录并使用带
      xsec_token 的完整链接。「获取全部评论」会在后台持续采集，直到平台没有更多评论或你点停止。
    </p>

    <div v-if="job" class="collect__job">
      <span v-if="jobRunning">
        后台采集中：已采集 {{ job.total }} 条（进度 {{ job.progress }}%）
      </span>
      <span v-else-if="job.status === 'completed'">全量采集完成：共 {{ job.total }} 条</span>
      <span v-else-if="job.status === 'cancelled'">已停止采集，已采集的数据仍保存在本地</span>
      <span v-else-if="job.status === 'failed'">{{ job.error ?? '采集失败' }}</span>
      <button v-if="jobRunning" type="button" class="collect__job-stop" @click="stopJob">
        停止采集
      </button>
    </div>

    <p v-if="error" class="collect__error">{{ error }}</p>

    <EmptyState
      v-if="!result && !loading"
      title="还没有采集结果"
      description="粘贴 Bilibili、抖音或小红书链接，设置评论数量后开始采集。"
    />

    <div v-if="result" class="collect__result">
      <header class="collect__result-head">
        <div>
          <h2>{{ result.content.title }}</h2>
          <p>
            {{ result.content.platform }} · {{ result.content.author ?? '未知作者' }} · 共
            {{ result.totalFetched }} 条
          </p>
          <a :href="result.content.url" target="_blank" rel="noreferrer">打开原链接</a>
        </div>
        <div class="collect__exports">
          <button type="button" @click="exportAs('md')">导出 Markdown</button>
          <button type="button" @click="exportAs('xlsx')">导出 Excel</button>
          <button type="button" @click="exportAs('txt')">导出 TXT</button>
        </div>
      </header>

      <ul v-if="result.warnings.length > 0" class="collect__warnings">
        <li v-for="warning in result.warnings" :key="warning">{{ warningText(warning) }}</li>
      </ul>

      <p v-if="exportTip" class="collect__hint">{{ exportTip }}</p>

      <div class="collect__table-wrap">
        <table class="collect__table">
          <thead>
            <tr>
              <th>点赞</th>
              <th>回复</th>
              <th>内容</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="comment in tableRows" :key="comment.platformCommentId">
              <td>{{ comment.likeCount }}</td>
              <td>{{ comment.replyCount }}</td>
              <td
                class="collect__text"
                :class="{ 'is-reply': comment.parentPlatformCommentId !== null }"
              >
                {{ comment.text }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>

<style scoped>
.collect {
  height: 100%;
  overflow-y: auto;
  padding: 24px 20px 40px;
  max-width: 1000px;
  margin: 0 auto;
}

.collect__intro {
  margin: 0 0 16px;
  color: var(--os-text-3);
  font-size: 13px;
}

.collect__header h1 {
  margin: 0;
  font-size: var(--font-2xl);
}

.collect__header p {
  margin: var(--space-2) 0 var(--space-5);
  color: var(--color-text-secondary);
  font-size: var(--font-sm);
}

.collect__form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 140px auto auto auto;
  gap: var(--space-3);
  align-items: end;
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.collect__field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--font-xs);
  color: var(--color-text-secondary);
}

.collect__field input {
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  font-size: var(--font-sm);
}

.collect__check {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--font-sm);
  color: var(--color-text-secondary);
  padding-bottom: var(--space-2);
}

.collect__submit {
  border: none;
  border-radius: var(--radius-md);
  background: var(--color-primary);
  color: #fff;
  padding: var(--space-2) var(--space-5);
  font-size: var(--font-sm);
  font-weight: 600;
  height: 38px;
}

.collect__submit:disabled {
  opacity: 0.6;
}

.collect__submit--ghost {
  background: transparent;
  border: 1px solid var(--color-border);
  color: var(--color-text-secondary);
}

.collect__job {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
  margin-top: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  font-size: var(--font-sm);
}

.collect__job-stop {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-danger);
  padding: 4px 10px;
  font-size: var(--font-xs);
}

.collect__hint {
  margin: var(--space-3) 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.collect__error {
  margin: var(--space-3) 0 0;
  color: var(--color-danger);
  font-size: var(--font-sm);
}

.collect__warnings {
  margin: var(--space-2) 0;
  padding-left: 18px;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.collect__warnings li + li {
  margin-top: 2px;
}

.collect__result {
  margin-top: var(--space-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  padding: var(--space-4);
}

.collect__result-head {
  display: flex;
  justify-content: space-between;
  gap: var(--space-4);
  flex-wrap: wrap;
  margin-bottom: var(--space-3);
}

.collect__result-head h2 {
  margin: 0;
  font-size: var(--font-lg);
}

.collect__result-head p {
  margin: var(--space-1) 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.collect__exports {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
}

.collect__exports button {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  padding: 6px 10px;
  font-size: var(--font-xs);
}

.collect__table-wrap {
  max-height: 420px;
  overflow: auto;
  border-top: 1px solid var(--color-border);
}

.collect__table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--font-sm);
}

.collect__table th,
.collect__table td {
  padding: var(--space-2);
  border-bottom: 1px solid var(--color-border);
  text-align: left;
  vertical-align: top;
}

.collect__table th {
  color: var(--color-text-tertiary);
  font-weight: 500;
}

.collect__text {
  white-space: pre-wrap;
}

.collect__text.is-reply {
  padding-left: 24px;
  color: var(--color-text-secondary);
}

@media (max-width: 760px) {
  .collect__form {
    grid-template-columns: 1fr;
  }
}
</style>
