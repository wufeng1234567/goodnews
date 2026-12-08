<script setup lang="ts">
import PlatformAccountPool from './PlatformAccountPool.vue'
import XAccountManager from './XAccountManager.vue'
</script>

<template>
  <section class="platform-auth">
    <header class="platform-auth__head">
      <h2>平台账号池与登录态</h2>
      <p>
        所有账号 Cookie 均在本机加密保存并隔离浏览器目录，界面明牌展示已识别的昵称、UID 与校验状态。
      </p>
    </header>

    <PlatformAccountPool />
    <XAccountManager />
  </section>
</template>

<style scoped>
.platform-auth {
  margin-top: 22px;
  padding-top: 18px;
  border-top: 1px solid var(--os-border-soft);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.platform-auth__head h2 { margin: 0 0 4px; font-size: 16px; }
.platform-auth__head p { margin: 0; font-size: 12.5px; color: var(--os-text-3); }
</style>
