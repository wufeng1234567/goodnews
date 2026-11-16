<script setup lang="ts">
const appName = 'goodnews'
const tagline = '信息获取与信息质量评估工作台'
</script>

<template>
  <main class="shell">
    <header class="shell__header">
      <h1 class="shell__title">
        {{ appName }}
      </h1>
      <p class="shell__tagline">
        {{ tagline }}
      </p>
    </header>
    <section class="shell__body">
      <p class="shell__hint">Phase 1 骨架已就绪：后端 Fastify 与前端 Vue 共用 pnpm workspace。</p>
    </section>
  </main>
</template>

<style scoped>
.shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-6);
  padding: var(--space-8);
  background: var(--color-bg);
  color: var(--color-text);
}

.shell__header {
  text-align: center;
}

.shell__title {
  margin: 0;
  font-size: var(--font-3xl);
  letter-spacing: -0.02em;
}

.shell__tagline {
  margin: var(--space-2) 0 0;
  color: var(--color-text-secondary);
  font-size: var(--font-md);
}

.shell__body {
  width: min(560px, 100%);
  padding: var(--space-6);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-sm);
}

.shell__hint {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-sm);
  line-height: 1.7;
}
</style>
