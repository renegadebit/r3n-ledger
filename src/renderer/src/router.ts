import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'
import type { IconName } from './components/AppIcon.vue'

export interface NavItem {
  name: string
  path: string
  title: string
  icon: IconName
}

export const NAV_ITEMS: NavItem[] = [
  { name: 'overview', path: '/', title: 'Overview', icon: 'overview' },
  { name: 'transactions', path: '/transactions', title: 'Transactions', icon: 'transactions' },
  { name: 'review', path: '/review', title: 'Review Queue', icon: 'review' },
  { name: 'adjustments', path: '/adjustments', title: 'Adjustments', icon: 'adjustments' },
  { name: 'rules', path: '/rules', title: 'Rules', icon: 'rules' },
  { name: 'categories', path: '/categories', title: 'Categories', icon: 'categories' },
  { name: 'businesses', path: '/businesses', title: 'Businesses', icon: 'businesses' },
  { name: 'accounts', path: '/accounts', title: 'Bank Accounts', icon: 'accounts' },
  { name: 'imports', path: '/imports', title: 'Imports', icon: 'imports' },
  { name: 'reports', path: '/reports', title: 'Reports', icon: 'reports' },
  { name: 'settings', path: '/settings', title: 'Settings', icon: 'settings' }
]

const views: Record<string, RouteRecordRaw['component']> = {
  overview: () => import('./views/OverviewView.vue'),
  transactions: () => import('./views/TransactionsView.vue'),
  review: () => import('./views/ReviewQueueView.vue'),
  adjustments: () => import('./views/AdjustmentsView.vue'),
  rules: () => import('./views/RulesView.vue'),
  categories: () => import('./views/CategoriesView.vue'),
  businesses: () => import('./views/BusinessesView.vue'),
  accounts: () => import('./views/AccountsView.vue'),
  imports: () => import('./views/ImportsView.vue'),
  reports: () => import('./views/ReportsView.vue'),
  settings: () => import('./views/SettingsView.vue')
}

export const router = createRouter({
  // Hash history works with file:// in packaged builds.
  history: createWebHashHistory(),
  routes: [
    ...NAV_ITEMS.map((item) => ({
      path: item.path,
      name: item.name,
      component: views[item.name]!,
      meta: { title: item.title }
    })),
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ]
})

router.afterEach((to) => {
  document.title = to.meta.title ? `${String(to.meta.title)} · R3N Ledger` : 'R3N Ledger'
})
