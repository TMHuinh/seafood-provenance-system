import { watch } from 'vue'
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'

import HomePage from '../pages/home/HomePage.vue'
import { useAuthStore } from '../stores/auth.store'
import {
  clearStaffActivation,
  parseStaffActivation,
  saveStaffActivation,
  STAFF_ACTIVATION_PATH,
  STAFF_ACTIVATION_ROUTE,
} from '../pages/organizations/staff-activation'

const adminRoutes: RouteRecordRaw[] = [
  { path: '/admin', name: 'admin-overview', component: () => import('../pages/admin/AdminOverview.vue') },
  { path: '/admin/users', name: 'admin-users', component: () => import('../pages/admin/UsersPage.vue') },
  { path: '/admin/units/:id?', name: 'admin-units', component: () => import('../pages/admin/AdminUnits.vue') },
  { path: '/admin/farming/:level(farms|ponds|batches)?/:id?', name: 'admin-farming', component: () => import('../pages/admin/AdminFarming.vue') },
  { path: '/admin/lots', name: 'admin-lots', component: () => import('../pages/admin/AdminLots.vue') },
  { path: '/admin/trace/:id?', name: 'admin-trace', component: () => import('../pages/admin/AdminTrace.vue') },
  { path: '/admin/blockchain', name: 'admin-blockchain', component: () => import('../pages/admin/AdminBlockchain.vue') },
  { path: '/admin/reports', name: 'admin-reports', component: () => import('../pages/admin/AdminReports.vue') },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  async scrollBehavior(to, from, savedPosition) {
    const role = useAuthStore().user?.role
    if (to.name === 'trace') return false
    const distributorMobile = role === 'DISTRIBUTOR' && document.querySelector('.distributor-mobile')
    if (distributorMobile || (role === 'TRANSPORTER' && document.querySelector('.transporter-mobile'))) {
      const content = document.getElementById('main-content')
      const restoringList = savedPosition && (distributorMobile
        ? ['distributor-overview', 'receipts', 'distributor-packaging', 'distributor-qr', 'receipt-detail', 'distributor-qr-detail'].includes(String(to.name))
        : to.name === 'home' || to.name === 'transports')
      const listReady = () => content?.querySelector(distributorMobile ? 'main.dist[aria-busy="false"]' : '.transport-workspace-page[aria-busy="false"]')
      if (restoringList && content && !listReady()) {
        // Restoring before the async list renders would clamp the saved position to the skeleton height.
        await new Promise<void>((resolve) => {
          const finish = () => {
            observer.disconnect()
            stop()
            resolve()
          }
          const observer = new MutationObserver(() => { if (listReady()) finish() })
          const stop = watch(router.currentRoute, finish)
          observer.observe(content, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-busy'] })
        })
        if (router.currentRoute.value !== to) return false
      }
      return savedPosition ?? ((distributorMobile ? to.path === from.path : to.fullPath === from.fullPath) ? false : { top: 0, left: 0 })
    }
    if (role !== 'FARMER' && role !== 'ADMIN') return false
    return savedPosition ?? (to.path === from.path ? false : { top: 0, left: 0 })
  },
  routes: [
    {
      path: '/trace/:traceCode/report',
      redirect: (to) => ({ name: 'trace', params: { traceCode: to.params.traceCode } }),
    },
    {
      path: '/lots',
      name: 'lots',
      component: () => import('../pages/lots/LotsPage.vue'),
      meta: { requiresAuth: true, roles: ['FARMER', 'ADMIN'] },
    },
    {
      path: '/statistics/production',
      name: 'production',
      component: () => import('../pages/lots/ProductionPage.vue'),
      meta: { requiresAuth: true, roles: ['FARMER', 'ADMIN'] },
    },
    {
      path: '/lots/:lotId/report',
      name: 'lot-report',
      component: () => import('../pages/lots/LotReportPage.vue'),
      meta: { requiresAuth: true, roles: ['FARMER', 'ADMIN'] },
    },
    {
      path: '/trace/:traceCode',
      name: 'trace',
      component: () => import('../pages/trace/TracePage.vue'),
    },
    {
      path: '/',
      name: 'home',
      component: HomePage,
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('../pages/auth/LoginPage.vue'),
      meta: { guestOnly: true },
    },
    {
      path: '/forgot-password',
      name: 'forgot-password',
      component: () => import('../pages/auth/ForgotPasswordPage.vue'),
    },
    {
      path: '/reset-password',
      name: 'reset-password',
      component: () => import('../pages/auth/ResetPasswordPage.vue'),
    },
    ...adminRoutes.map(record => ({ ...record, meta: { requiresAuth: true, role: 'ADMIN' } })),
    {
      path: '/register',
      name: 'register',
      component: () => import('../pages/auth/RegisterPage.vue'),
      meta: { guestOnly: true },
    },
    {
      path: STAFF_ACTIVATION_PATH,
      name: STAFF_ACTIVATION_ROUTE,
      component: () => import('../pages/organizations/StaffActivationPage.vue'),
    },
    {
      path: '/profile',
      name: 'personal-profile',
      component: () => import('../pages/auth/PersonalProfilePage.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/organizations',
      component: () => import('../pages/organizations/OrganizationWorkspace.vue'),
      meta: { requiresAuth: true, role: 'FARMER' },
      children: [
        {
          path: '',
          name: 'organizations',
          component: () => import('../pages/organizations/OrganizationOverview.vue'),
        },
        {
          path: ':orgId/profile',
          name: 'org-profile',
          component: () => import('../pages/organizations/OrganizationProfile.vue'),
          props: true,
        },
        {
          path: ':orgId/staff',
          name: 'org-staff',
          component: () => import('../pages/organizations/OrganizationStaff.vue'),
          props: true,
        },
        {
          path: ':orgId/staff/:memberId',
          name: 'org-staff-detail',
          component: () => import('../pages/organizations/OrganizationStaff.vue'),
          props: true,
        },
      ],
    },
    {
      path: '/farms',
      name: 'farms',
      component: () => import('../pages/farms/FarmsPage.vue'),
      meta: { requiresAuth: true },
    },
    ...([
      ['farm-ponds', 'ponds', 'ponds'],
      ['farm-batches', 'batches', 'batches'],
      ['farm-logs', 'logs', 'logs'],
      ['farm-harvest', 'harvest', 'harvest'],
      ['farm-transport', 'transports', 'transport'],
    ] as const).map(([name, path, section]) => ({
      path: `/management/${path}`,
      name,
      component: () => import('../pages/farms/FarmWorkspace.vue'),
      props: { section },
      meta: { requiresAuth: true, role: 'FARMER' },
    })),
    {
      path: '/transports',
      name: 'transports',
      component: () => import('../pages/transports/TransporterDashboard.vue'),
      meta: { requiresAuth: true, role: 'TRANSPORTER' },
    },
    {
      path: '/distributor',
      name: 'distributor-overview',
      component: () => import('../pages/distributor/Overview.vue'),
      meta: { requiresAuth: true, role: 'DISTRIBUTOR' },
    },
    {
      path: '/receipts',
      name: 'receipts',
      component: () => import('../pages/distributor/ShipmentCollection.vue'),
      meta: { requiresAuth: true, role: 'DISTRIBUTOR' },
    },
    {
      path: '/receipts/:transportId',
      name: 'receipt-detail',
      component: () => import('../pages/distributor/ReceiptDetail.vue'),
      meta: { requiresAuth: true, role: 'DISTRIBUTOR' },
    },
    {
      path: '/distributor/packaging',
      name: 'distributor-packaging',
      component: () => import('../pages/distributor/ShipmentCollection.vue'),
      props: { packaging: true },
      meta: { requiresAuth: true, role: 'DISTRIBUTOR' },
    },
    {
      path: '/distributor/qr',
      name: 'distributor-qr',
      component: () => import('../pages/distributor/QrList.vue'),
      meta: { requiresAuth: true, role: 'DISTRIBUTOR' },
    },
    {
      path: '/distributor/qr/:traceCode',
      name: 'distributor-qr-detail',
      component: () => import('../pages/distributor/QrDetail.vue'),
      meta: { requiresAuth: true, role: 'DISTRIBUTOR' },
    },
    {
      path: '/distributor/labels',
      name: 'distributor-labels',
      component: () => import('../pages/distributor/ProductLabels.vue'),
      meta: { requiresAuth: true, role: 'DISTRIBUTOR' },
    },
    {
      path: '/farms/:farmId',
      name: 'farm-detail',
      component: () => import('../pages/farms/ProductionScopeDetail.vue'),
      props: true,
      meta: { requiresAuth: true },
    },
    {
      path: '/farms/:farmId/ponds/:pondId',
      name: 'pond-detail',
      component: () => import('../pages/farms/ProductionScopeDetail.vue'),
      props: true,
      meta: { requiresAuth: true },
    },
    {
      path: '/farms/:farmId/ponds',
      name: 'ponds',
      component: () => import('../pages/ponds/PondsPage.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/farms/:farmId/ponds/:pondId/batches',
      name: 'pond-batches',
      component: () => import('../pages/batches/PondBatchesPage.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/farms/:farmId/ponds/:pondId/batches/:batchId/logs',
      name: 'farming-logs',
      component: () => import('../pages/batches/FarmingLogsPage.vue'),
      meta: { requiresAuth: true },
    },
    // Keep bookmarks and previously emailed links working on the canonical routes.
    ...Object.entries({
      '/lo-hang': 'lots',
      '/lo-hang/:lotId/bao-cao': 'lot-report',
      '/thong-ke/san-luong': 'production',
      '/xac-nhan-noi-lam-viec': STAFF_ACTIVATION_ROUTE,
      '/ho-so-ca-nhan': 'personal-profile',
      '/to-chuc': 'organizations',
      '/to-chuc/:orgId/ho-so': 'org-profile',
      '/to-chuc/:orgId/nhan-vien': 'org-staff',
      '/to-chuc/:orgId/nhan-vien/:memberId': 'org-staff-detail',
      '/quan-ly/ao-nuoi': 'farm-ponds',
      '/quan-ly/vu-nuoi': 'farm-batches',
      '/quan-ly/nhat-ky': 'farm-logs',
      '/quan-ly/thu-hoach': 'farm-harvest',
      '/quan-ly/van-chuyen': 'farm-transport',
      '/farms/:farmId/chi-tiet': 'farm-detail',
    }).map(([path, name]) => ({ path, redirect: { name } })),
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
})

router.beforeEach(async (to) => {
  const authStore = useAuthStore()

  if (to.name === STAFF_ACTIVATION_ROUTE && (to.hash || Object.hasOwn(to.query, 'staff_token'))) {
    const credential = parseStaffActivation(to.hash, to.query.staff_token)
    if (credential) saveStaffActivation(credential)
    else clearStaffActivation()
    return { name: STAFF_ACTIVATION_ROUTE, replace: true }
  }

  if (to.meta.guestOnly && authStore.isAuthenticated) {
    return { name: 'home' }
  }

  if (to.meta.requiresAuth && !authStore.isAuthenticated) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }

  if ((to.meta.role || to.meta.roles) && !authStore.user) await authStore.fetchMe()
  if (to.meta.requiresAuth && !authStore.isAuthenticated) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }
  if (to.meta.role && authStore.user?.role !== to.meta.role) return { name: 'home' }
  if (Array.isArray(to.meta.roles) && !to.meta.roles.includes(authStore.user?.role)) return { name: 'home' }
  if (to.name === 'home' && authStore.isAuthenticated) {
    if (!authStore.user) await authStore.fetchMe()
    if (authStore.user?.role === 'DISTRIBUTOR') return { name: 'distributor-overview', replace: true }
    if (authStore.user?.role === 'ADMIN') return { name: 'admin-overview', replace: true }
  }
  if (authStore.user?.role === 'ADMIN') {
    if (to.name === 'lots') return { name: 'admin-lots', query: to.query, replace: true }
    if (to.name === 'production') return { name: 'admin-reports', query: to.query, replace: true }
    if (to.name === 'lot-report') return { name: 'admin-trace', params: { id: to.params.lotId }, replace: true }
  }
  if (to.name === 'receipts' && typeof to.query.trip === 'string' && to.query.trip) {
    const { trip, ...query } = to.query
    return { name: 'receipt-detail', params: { transportId: trip }, query, replace: true }
  }

  return true
})

export default router
