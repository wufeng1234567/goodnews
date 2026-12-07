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
      redirect: '/search'
    },
    {
      path: '/search',
      name: 'search',
      component: () => import('@/views/search/index.vue'),
      meta: { title: '信息搜索', hint: '全网搜 · 热点订阅' }
    },
    {
      path: '/collect',
      name: 'collect',
      component: () => import('@/views/collect/index.vue'),
      meta: { title: '定向采集', hint: '社媒定向 · X 博主 · 评价导入' }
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
