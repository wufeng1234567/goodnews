import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'chat',
      component: () => import('@/views/chat/index.vue')
    },
    {
      path: '/collect',
      name: 'collect',
      component: () => import('@/views/collect/index.vue')
    },
    {
      path: '/history',
      name: 'history',
      component: () => import('@/views/history/index.vue')
    },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('@/views/settings/index.vue')
    }
  ]
})
