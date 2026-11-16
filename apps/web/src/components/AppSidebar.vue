<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'

const route = useRoute()
const router = useRouter()

const navItems = [
  { name: 'chat', path: '/', label: '对话', icon: '✦' },
  { name: 'collect', path: '/collect', label: '手动采集', icon: '☷' },
  { name: 'history', path: '/history', label: '历史', icon: '◷' },
  { name: 'settings', path: '/settings', label: '设置', icon: '⚙' }
]

function newChat() {
  if (route.name !== 'chat') {
    void router.push('/')
  }
  window.dispatchEvent(new CustomEvent('goodnews:new-chat'))
}
</script>

<template>
  <aside class="sidebar">
    <div class="sidebar__brand">
      <img class="sidebar__logo" src="/goodnews.ico" alt="goodnews" />
      <div class="sidebar__brand-text">
        <strong>goodnews</strong>
        <span>信息质量工作台</span>
      </div>
    </div>

    <button class="sidebar__new" type="button" @click="newChat">＋ 新建对话</button>

    <nav class="sidebar__nav" aria-label="主导航">
      <RouterLink
        v-for="item in navItems"
        :key="item.name"
        :to="item.path"
        class="sidebar__link"
        :class="{ 'sidebar__link--active': route.name === item.name }"
      >
        <span class="sidebar__icon" aria-hidden="true">{{ item.icon }}</span>
        <span class="sidebar__label">{{ item.label }}</span>
      </RouterLink>
    </nav>

    <div class="sidebar__footer">
      <p>仅本机运行</p>
      <p>127.0.0.1</p>
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-5) var(--space-4);
  border-right: 1px solid var(--color-border);
  background: var(--color-surface);
  height: 100vh;
}

.sidebar__brand {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 0 var(--space-2);
}

.sidebar__logo {
  width: 34px;
  height: 34px;
  border-radius: var(--radius-md);
}

.sidebar__brand-text {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}

.sidebar__brand-text strong {
  font-size: var(--font-md);
}

.sidebar__brand-text span {
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
}

.sidebar__new {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-primary-weak);
  color: var(--color-primary);
  padding: var(--space-3);
  font-size: var(--font-sm);
  font-weight: 600;
  transition: background var(--duration-fast) ease;
}

.sidebar__new:hover {
  background: var(--color-surface-alt);
}

.sidebar__nav {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.sidebar__link {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3);
  border-radius: var(--radius-md);
  color: var(--color-text-secondary);
  font-size: var(--font-sm);
}

.sidebar__link:hover {
  background: var(--color-surface-alt);
  text-decoration: none;
}

.sidebar__link--active {
  background: var(--color-primary-weak);
  color: var(--color-primary);
  font-weight: 600;
}

.sidebar__icon {
  width: 18px;
  text-align: center;
}

.sidebar__footer {
  margin-top: auto;
  padding: var(--space-2);
  color: var(--color-text-tertiary);
  font-size: var(--font-xs);
  line-height: 1.6;
}

.sidebar__footer p {
  margin: 0;
}

@media (max-width: 900px) {
  .sidebar {
    padding: var(--space-4) var(--space-2);
    align-items: center;
  }

  .sidebar__brand-text,
  .sidebar__label,
  .sidebar__footer {
    display: none;
  }

  .sidebar__new {
    width: 44px;
    overflow: hidden;
    white-space: nowrap;
    padding: var(--space-3) 0;
  }
}
</style>
