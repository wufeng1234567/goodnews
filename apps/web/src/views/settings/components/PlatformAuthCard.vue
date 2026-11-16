<script setup lang="ts">
import { onMounted, reactive } from 'vue'
import { usePlatformCreds } from '../composables/usePlatformCreds'
import type { PlatformName } from '@/api/resources'

const { items, loading, busy, error, message, load, save, remove } = usePlatformCreds()

const platforms: Array<{ id: PlatformName; label: string; note: string }> = [
  {
    id: 'bilibili',
    label: 'Bilibili',
    note: '导入浏览器 Cookie（SESSDATA 等），可提升深翻页通过率'
  },
  {
    id: 'douyin',
    label: '抖音',
    note: '导入包含 sessionid 的 Cookie；一级评论匿名可用，楼中楼需要登录态'
  },
  {
    id: 'xiaohongshu',
    label: '小红书',
    note: '需要 Cookie 与 xsec_token；Web API 还需页面签名，当前采集未启用'
  }
]

const drafts = reactive<Record<PlatformName, { cookie: string; xsecToken: string }>>({
  bilibili: { cookie: '', xsecToken: '' },
  douyin: { cookie: '', xsecToken: '' },
  xiaohongshu: { cookie: '', xsecToken: '' }
})

function statusOf(platform: PlatformName) {
  return items.value.find((item) => item.platform === platform)
}

async function submit(platform: PlatformName) {
  const draft = drafts[platform]
  await save(platform, draft.cookie, draft.xsecToken)
  draft.cookie = ''
  draft.xsecToken = ''
}

onMounted(load)
</script>

<template>
  <section class="platform-auth">
    <header class="platform-auth__head">
      <h2>平台登录态</h2>
      <p>Cookie 使用 AES-256-GCM 加密保存在本机 SQLite，接口只返回掩码。</p>
    </header>

    <p v-if="error" class="platform-auth__error">{{ error }}</p>
    <p v-if="message" class="platform-auth__ok">{{ message }}</p>
    <p v-if="loading" class="platform-auth__hint">读取中…</p>

    <article v-for="platform in platforms" :key="platform.id" class="platform-card">
      <header class="platform-card__head">
        <div>
          <strong>{{ platform.label }}</strong>
          <p>{{ platform.note }}</p>
        </div>
        <span class="platform-card__badge" :class="{ 'is-on': statusOf(platform.id)?.hasCookie }">
          {{
            statusOf(platform.id)?.hasCookie
              ? `已保存 · ${statusOf(platform.id)?.cookieMasked}`
              : '未登录'
          }}
        </span>
      </header>

      <div class="platform-card__form">
        <label>
          <span>Cookie</span>
          <textarea
            v-model="drafts[platform.id].cookie"
            rows="2"
            :placeholder="
              statusOf(platform.id)?.hasCookie
                ? '粘贴新 Cookie 可覆盖（留空表示不修改）'
                : '粘贴浏览器 Cookie'
            "
          />
        </label>

        <label v-if="platform.id === 'xiaohongshu'">
          <span>xsec_token</span>
          <input
            v-model="drafts[platform.id].xsecToken"
            :placeholder="
              statusOf(platform.id)?.hasXsecToken
                ? '已保存，留空表示不修改'
                : '笔记链接中的 xsec_token'
            "
          />
        </label>

        <div class="platform-card__actions">
          <button
            type="button"
            class="platform-card__btn"
            :disabled="busy === platform.id"
            @click="submit(platform.id)"
          >
            {{ busy === platform.id ? '保存中…' : '保存登录态' }}
          </button>
          <button
            v-if="statusOf(platform.id)?.hasCookie"
            type="button"
            class="platform-card__btn platform-card__btn--ghost"
            :disabled="busy === platform.id"
            @click="remove(platform.id)"
          >
            清除
          </button>
        </div>
      </div>
    </article>
  </section>
</template>

<style scoped>
.platform-auth {
  margin-top: 24px;
  padding-top: 20px;
  border-top: 1px solid var(--os-border-soft);
}

.platform-auth__head h2 {
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 600;
}

.platform-auth__head p {
  margin: 0 0 14px;
  color: var(--os-text-3);
  font-size: 12.5px;
}

.platform-auth__error {
  margin: 0 0 10px;
  color: var(--os-danger);
  font-size: 13px;
}

.platform-auth__ok {
  margin: 0 0 10px;
  color: var(--os-success);
  font-size: 13px;
}

.platform-auth__hint {
  margin: 0 0 10px;
  color: var(--os-text-4);
  font-size: 12.5px;
}

.platform-card {
  margin-bottom: 12px;
  padding: 14px 16px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius);
  background: var(--gn-card);
}

.platform-card__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.platform-card__head strong {
  font-size: 14px;
}

.platform-card__head p {
  margin: 2px 0 0;
  color: var(--os-text-3);
  font-size: 12px;
  line-height: 1.5;
}

.platform-card__badge {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--os-bg-subtle);
  color: var(--os-text-3);
  font-size: 11px;
  white-space: nowrap;
}

.platform-card__badge.is-on {
  background: var(--gn-accent-soft);
  color: var(--os-primary);
}

.platform-card__form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.platform-card__form label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--os-text-3);
}

.platform-card__form textarea,
.platform-card__form input {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--os-border);
  border-radius: var(--os-radius-sm);
  background: #fffdf8;
  color: var(--os-text);
  font-size: 13px;
  outline: none;
  resize: vertical;
}

.platform-card__form textarea:focus,
.platform-card__form input:focus {
  border-color: var(--dsw-static-neutral-bluish-400);
}

.platform-card__actions {
  display: flex;
  gap: 8px;
}

.platform-card__btn {
  border: none;
  border-radius: var(--os-radius-sm);
  background: var(--os-primary);
  color: #fff;
  padding: 7px 14px;
  font-size: 12.5px;
  font-weight: 500;
}

.platform-card__btn:disabled {
  opacity: 0.6;
}

.platform-card__btn--ghost {
  background: transparent;
  border: 1px solid var(--os-border);
  color: var(--os-text-2);
}
</style>
