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
      redirect: '/collect'
    },
    {
      path: '/collect',
      name: 'collect',
      component: () => import('@/views/collect/index.vue'),
      meta: { title: '信息采集', hint: '全网搜 · 热点订阅 · 关注博主' }
    },
    {
      path: '/history',
      name: 'history',
      component: () => import('@/views/history/index.vue'),
      meta: { title: '记录与收藏', hint: '收藏夹 · 鉴定 · 检索 · 评价' }
    },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('@/views/settings/index.vue'),
      meta: { title: '设置', hint: '模型与连接' }
    }
  ]
})
