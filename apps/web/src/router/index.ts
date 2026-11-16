import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'chat',
      component: () => import('@/views/chat/index.vue'),
      meta: { title: '智能对话', hint: '采集 · 评价 · 导出' }
    },
    {
      path: '/diagnose',
      name: 'diagnose',
      component: () => import('@/views/diagnose/index.vue'),
      meta: { title: '可信度诊断', hint: '问题标签 · 证据链 · 待核实' }
    },
    {
      path: '/collect',
      name: 'collect',
      component: () => import('@/views/collect/index.vue'),
      meta: { title: '手动采集', hint: 'Bilibili 评论与楼中楼' }
    },
    {
      path: '/history',
      name: 'history',
      component: () => import('@/views/history/index.vue'),
      meta: { title: '历史评价', hint: '筛选与回放' }
    },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('@/views/settings/index.vue'),
      meta: { title: '设置', hint: '模型与连接' }
    }
  ]
})
