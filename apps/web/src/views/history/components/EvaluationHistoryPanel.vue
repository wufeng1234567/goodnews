<script setup lang="ts">
import { computed, onActivated, onMounted } from 'vue'
import EmptyState from '@/components/EmptyState.vue'
import { useHistory } from '../composables/useHistory'

const { items, total, loading, hasLoaded, error, platform, keyword, detail, load, openDetail, closeDetail } =
  useHistory()

const FACT_LABEL: Record<string, string> = {
  supported: '有证据支持',
  partially_supported: '部分有证据',
  insufficient: '证据不足',
  conflicting: '存在矛盾',
  unverifiable: '无法核实',
  opinion: '观点/预测'
}

type DimensionRow = {
  name?: string
  label?: string
  score?: number
  reason?: string
}

const dimensionRows = computed<DimensionRow[]>(() => {
  const raw = detail.value?.dimensions
  return Array.isArray(raw) ? (raw as DimensionRow[]) : []
})

onMounted(() => {
  void load()
})

onActivated(() => {
  if (hasLoaded.value) void load({ silent: true })
})
</script>

<template>
  <div class="eh">
    <div class="eh__bar">
      <p class="eh__count">共 {{ total }} 条</p>
      <div class="eh__filters">
        <select v-model="platform" aria-label="平台筛选" @change="void load({ silent: hasLoaded })">
          <option value="">全部平台</option>
          <option value="bilibili">Bilibili</option>
          <option value="douyin">抖音</option>
          <option value="xiaohongshu">小红书</option>
        </select>
        <input v-model="keyword" placeholder="关键词" aria-label="关键词筛选" @keyup.enter="void load({ silent: hasLoaded })" />
        <button type="button" @click="void load({ silent: hasLoaded })">筛选</button>
      </div>
    </div>

    <p v-if="error" class="eh__error">{{ error }}</p>

    <EmptyState
      v-if="hasLoaded && !loading && items.length === 0"
      title="还没有评价记录"
      description="在智能对话里评价内容或到信息采集页抓取评论后，记录会出现在这里。"
    />

    <div v-else-if="items.length > 0" class="eh__table-wrap">
      <table class="eh__table">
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
              <span class="eh__badge">{{ FACT_LABEL[item.factStatus] ?? item.factStatus }}</span>
            </td>
            <td class="eh__title">{{ item.title ?? item.sourceUrl ?? '未命名' }}</td>
            <td>{{ item.platform ?? '通用' }}</td>
            <td>{{ item.overall ?? '—' }}</td>
            <td>{{ new Date(item.createdAt).toLocaleString() }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="detail" class="eh__detail" role="dialog" aria-label="评价详情">
      <header class="eh__dhead">
        <strong>评价详情</strong>
        <button type="button" @click="closeDetail">关闭</button>
      </header>
      <p class="eh__summary">{{ String(detail.summary ?? '') }}</p>
      <p class="eh__meta">
        结论：{{ FACT_LABEL[String(detail.factStatus)] ?? String(detail.factStatus) }} · 总分：{{
          detail.overall ?? '—'
        }}
      </p>

      <ul v-if="dimensionRows.length > 0" class="eh__dims">
        <li v-for="(dim, idx) in dimensionRows" :key="idx" class="eh__dim">
          <div class="eh__dim-top">
            <span>{{ dim.label ?? dim.name ?? `维度 ${idx + 1}` }}</span>
            <strong>{{ typeof dim.score === 'number' ? `${dim.score} 分` : '—' }}</strong>
          </div>
          <div v-if="typeof dim.score === 'number'" class="eh__dim-track">
            <div class="eh__dim-fill" :style="{ width: `${Math.min(100, Math.max(0, dim.score))}%` }" />
          </div>
          <p v-if="dim.reason" class="eh__dim-reason">{{ dim.reason }}</p>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.eh { display: flex; flex-direction: column; gap: 12px; }
.eh__bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.eh__count { margin: 0; color: var(--os-text-3); font-size: 12.5px; }
.eh__filters { display: flex; gap: 6px; flex-wrap: wrap; }
.eh__filters select,
.eh__filters input,
.eh__filters button {
  height: 30px; padding: 0 10px; border: 1px solid var(--os-border); border-radius: 8px;
  background: var(--gn-card); color: var(--os-text-2); font-size: 12.5px;
}
.eh__error { margin: 0; color: var(--os-danger); font-size: 12.5px; }
.eh__table-wrap {
  border: 1px solid var(--os-border-soft); border-radius: 10px; overflow: hidden; background: var(--gn-card);
}
.eh__table { width: 100%; border-collapse: collapse; font-size: 13px; }
.eh__table th,
.eh__table td { padding: 10px 12px; border-bottom: 1px solid var(--os-border-soft); text-align: left; }
.eh__table th { color: var(--os-text-4); font-weight: 500; font-size: 12px; background: var(--os-bg-subtle); }
.eh__table tbody tr { cursor: pointer; }
.eh__table tbody tr:hover { background: color-mix(in srgb, var(--os-bg-subtle) 55%, transparent); }
.eh__title { max-width: 380px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.eh__badge {
  padding: 2px 8px; border-radius: 999px; background: var(--gn-accent-soft);
  color: var(--os-primary); font-size: 11.5px;
}
.eh__detail {
  position: fixed; right: 20px; top: 64px; z-index: 45;
  width: min(420px, calc(100vw - 40px)); max-height: calc(100vh - 90px); overflow-y: auto;
  padding: 16px; border: 1px solid var(--os-border); border-radius: 12px;
  background: var(--gn-card); box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
}
.eh__dhead { display: flex; align-items: center; justify-content: space-between; }
.eh__dhead button { border: none; background: transparent; color: var(--os-primary); font-size: 12.5px; cursor: pointer; }
.eh__summary { margin: 10px 0 6px; font-size: 13px; color: var(--os-text); line-height: 1.5; }
.eh__meta { margin: 0 0 12px; color: var(--os-text-3); font-size: 12px; }
.eh__dims { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.eh__dim { padding: 8px 10px; border-radius: 8px; background: var(--os-bg-subtle); }
.eh__dim-top { display: flex; justify-content: space-between; font-size: 12.5px; margin-bottom: 5px; }
.eh__dim-track { height: 6px; border-radius: 999px; background: var(--os-border-soft); overflow: hidden; }
.eh__dim-fill { height: 100%; border-radius: 999px; background: var(--os-primary); }
.eh__dim-reason { margin: 5px 0 0; font-size: 11.5px; color: var(--os-text-3); line-height: 1.45; }
</style>
