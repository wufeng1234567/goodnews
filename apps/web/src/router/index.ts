import { createRouter, createWebHistory } from 'vue-router'

const SETTINGS_ROUTE_KEY = 'goodnews:settings:last-route:v1'
const VALID_SETTINGS_ACCOUNT_ROUTE = /^\/settings\/accounts\/(all|jd|taobao|xiaohongshu|douyin|bilibili|x)$/

function readInitialSettingsRedirect(): string {
  try {
    const saved = localStorage.getItem(SETTINGS_ROUTE_KEY)
    if (saved === '/settings/models' || (saved && VALID_SETTINGS_ACCOUNT_ROUTE.test(saved))) {
      return saved
    }
  } catch {
    // 忽略无痕模式或存储受限
  }
  return '/settings/accounts/all'
}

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
      meta: { title: '定向采集', hint: '社媒定向 · X 博主 · 评价导入', nav: 'collect' }
    },
    {
      path: '/collect/records/:id',
      component: () => import('@/views/collect/CollectRecordLayout.vue'),
      meta: { title: '采集记录', hint: '原始数据 · 分析报告', nav: 'collect' },
      children: [
        {
          path: '',
          redirect: (to) => `/collect/records/${encodeURIComponent(String(to.params.id))}/raw`
        },
        {
          path: 'raw',
          name: 'collect-record-raw',
          component: () => import('@/views/collect/CollectRecordRawView.vue'),
          meta: { title: '采集原始数据', hint: '楼层评论 · 用户信息 · 自由导出', nav: 'collect' }
        },
        {
          path: 'analysis',
          name: 'collect-record-analysis',
          component: () => import('@/views/collect/CollectRecordAnalysisView.vue'),
          meta: { title: '评论分析报告', hint: '楼层交锋 · 热点原话 · 延展视角', nav: 'collect' }
        }
      ]
    },
    {
      path: '/history',
      name: 'history',
      component: () => import('@/views/history/index.vue'),
      meta: { title: '记录与收藏', hint: '收藏夹 · 鉴定 · 检索 · 评价' }
    },
    {
      path: '/settings',
      component: () => import('@/views/settings/SettingsLayout.vue'),
      meta: { title: '设置', hint: '账号池 · 模型与检索', nav: 'settings' },
      children: [
        {
          path: '',
          redirect: () => readInitialSettingsRedirect()
        },
        {
          path: 'accounts',
          redirect: '/settings/accounts/all'
        },
        {
          path: 'accounts/:platform',
          name: 'settings-accounts',
          component: () => import('@/views/settings/SettingsAccountsView.vue'),
          meta: { title: '设置', hint: '多平台账号池与登录', nav: 'settings' }
        },
        {
          path: 'models',
          name: 'settings-models',
          component: () => import('@/views/settings/SettingsModelsView.vue'),
          meta: { title: '设置', hint: '模型连接与检索索引', nav: 'settings' }
        }
      ]
    }
  ]
})
