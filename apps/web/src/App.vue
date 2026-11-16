<script setup lang="ts">
import AppSidebar from '@/components/AppSidebar.vue'
</script>

<template>
  <div class="app">
    <AppSidebar />
    <main class="app__main">
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.app {
  display: grid;
  grid-template-columns: 248px minmax(0, 1fr);
  height: 100vh;
  overflow: hidden;
}

.app__main {
  min-width: 0;
  height: 100vh;
  overflow: hidden;
  background: var(--color-bg);
}

@media (max-width: 900px) {
  .app {
    grid-template-columns: 72px minmax(0, 1fr);
  }
}
</style>
