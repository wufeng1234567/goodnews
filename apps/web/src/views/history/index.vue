<script setup lang="ts">
import { onMounted } from 'vue'
import EmptyState from '@/components/EmptyState.vue'
import { useHistory } from './composables/useHistory'

const { items, total, loading, error, platform, keyword, detail, load, openDetail, closeDetail } =
  useHistory()

const FACT_LABEL: Record<string, string> = {
  supported: '有证据支持',
  partially_supported: '部分有证据',
  insufficient: '证据不足',
  conflicting: '存在矛盾',
  unverifiable: '无法核实',
  opinion: '观点/预测'
}

onMounted(load)
</script>

<template>
  <section class="history">
    <header class="history__header">
      <p class="history__count">共 {{ total }} 条，按时间倒序</p>
      <div class="history__filters">
        <select v-model="platform" aria-label="平台筛选" @change="load">
          <option value="">全部平台</option>
          <option value="bilibili">Bilibili</option>
          <option value="douyin">抖音</option>
          <option value="xiaohongshu">小红书</option>
        </select>
        <input v-model="keyword" placeholder="关键词" aria-label="关键词筛选" @keyup.enter="load" />
        <button type="button" @click="load">筛选</button>
      </div>
    </header>

    <p v-if="error" class="history__error">{{ error }}</p>

    <EmptyState
      v-if="!loading && items.length === 0"
      title="还没有历史记录"
      description="在对话里做一次评价，或到手动采集页采集评论后，这里会出现记录。"
    />

    <div v-else class="history__table-wrap">
      <table class="history__table">
        <thead>
          <tr>
            <th>结论</th>
            <th>标题</th>
            <th>平台</th>
            <th>总分</th>
            <th>时间</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id" @click="openDetail(item.id)">
            <td>
              <span class="history__badge">{{
                FACT_LABEL[item.factStatus] ?? item.factStatus
              }}</span>
            </td>
            <td class="history__title">{{ item.title ?? item.sourceUrl ?? '未命名' }}</td>
            <td>{{ item.platform ?? '通用' }}</td>
            <td>{{ item.overall ?? '—' }}</td>
            <td>{{ new Date(item.createdAt).toLocaleString() }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="detail" class="history__detail" role="dialog" aria-label="历史详情">
      <header>
        <h2>记录详情</h2>
        <button type="button" @click="closeDetail">关闭</button>
      </header>
      <p class="history__summary">{{ String(detail.summary ?? '') }}</p>
      <p class="history__meta">
        结论：{{ FACT_LABEL[String(detail.factStatus)] ?? String(detail.factStatus) }} · 总分：{{
          detail.overall ?? '—'
        }}
      </p>
      <pre class="history__json">{{ JSON.stringify(detail.dimensions ?? [], null, 2) }}</pre>
    </div>
  </section>
</template>

<style scoped>
.history {
  height: 100%;
  overflow-y: auto;
  padding: 24px 20px 40px;
  max-width: 1080px;
  margin: 0 auto;
}

.history__count {
  margin: 0;
  color: var(--os-text-3);
  font-size: 13px;
}

.history__header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--space-4);
  flex-wrap: wrap;
  margin-bottom: var(--space-5);
}

.history__header h1 {
  margin: 0;
  font-size: var(--font-2xl);
}

.history__header p {
  margin: var(--space-1) 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.history__filters {
  display: flex;
  gap: var(--space-2);
}

.history__filters select,
.history__filters input,
.history__filters button {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  padding: var(--space-2) var(--space-3);
  font-size: var(--font-sm);
}

.history__error {
  color: var(--color-danger);
  font-size: var(--font-sm);
}

.history__table-wrap {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--color-surface);
}

.history__table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--font-sm);
}

.history__table th,
.history__table td {
  padding: var(--space-3);
  border-bottom: 1px solid var(--color-border);
  text-align: left;
}

.history__table th {
  color: var(--color-text-tertiary);
  font-weight: 500;
  background: var(--color-surface-alt);
}

.history__table tbody tr {
  cursor: pointer;
}

.history__table tbody tr:hover {
  background: var(--color-surface-alt);
}

.history__title {
  max-width: 420px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history__badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-primary-weak);
  color: var(--color-primary);
  font-size: var(--font-xs);
}

.history__detail {
  position: fixed;
  right: var(--space-6);
  top: var(--space-6);
  width: min(420px, calc(100vw - 48px));
  max-height: calc(100vh - 48px);
  overflow: auto;
  padding: var(--space-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-md);
}

.history__detail header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.history__detail h2 {
  margin: 0;
  font-size: var(--font-lg);
}

.history__detail button {
  border: none;
  background: transparent;
  color: var(--color-primary);
  font-size: var(--font-sm);
}

.history__summary {
  margin: var(--space-3) 0;
  font-size: var(--font-sm);
}

.history__meta {
  margin: 0 0 var(--space-3);
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.history__json {
  margin: 0;
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--color-surface-alt);
  font-size: var(--font-xs);
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
