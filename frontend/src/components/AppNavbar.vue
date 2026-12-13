<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { VaButton, VaIcon } from 'vuestic-ui'
import { useRoute, useRouter } from 'vue-router'

import { useAuthStore } from '../stores/auth.store'
import { useOrganizationsStore } from '../stores/organizations.store'
import { roleLabels as organizationRoleLabels } from '../pages/organizations/model'
import { ROLE_LABELS } from '../types'
import FarmingDialog from './farming/FarmingDialog.vue'
import { farmingNavigation, matchesFarmingRoute } from './farming/farming-navigation'
import { adminNavigation } from '../pages/admin/admin-navigation'

const props = defineProps<{ collapsed?: boolean; transporterMobile?: boolean; distributorMobile?: boolean }>()
const emit = defineEmits<{ 'toggle-sidebar': [] }>()

const router = useRouter()
const route = useRoute()
const authStore = useAuthStore()
const organizations = useOrganizationsStore()
const isFarmer = computed(() => authStore.user?.role === 'FARMER')
const activeOrg = computed(() => organizations.current)
const orgName = computed(() => isFarmer.value ? activeOrg.value?.organizationName : authStore.organizationName)
function switchOrganization(event: Event) {
  organizations.select((event.target as HTMLSelectElement).value)
  void router.push({ name: 'home' })
}

const mobileMenuOpen = ref(false)
const farmerSheet = ref<'production' | 'more'>()
const farmerSheetOpen = computed({
  get: () => !!farmerSheet.value,
  set: (open: boolean) => { if (!open) farmerSheet.value = undefined },
})
const transportHistory = computed(() => route.name === 'transports' && route.query.tab === 'history')
watch(() => props.transporterMobile || props.distributorMobile, (mobile, wasMobile) => {
  if (wasMobile && !mobile) farmerSheetOpen.value = false
})
const mobileToggle = ref<HTMLButtonElement | null>(null)
const distributorToggle = ref<HTMLButtonElement | null>(null)
const drawerTrigger = ref<HTMLElement | null>(null)
const sidebar = ref<HTMLElement | null>(null)
const accountMenu = ref<HTMLDetailsElement | null>(null)
const accountToggle = ref<HTMLElement | null>(null)
watch(
  () => route.fullPath,
  () => {
    if (mobileMenuOpen.value) {
      mobileMenuOpen.value = false
      document.getElementById('main-content')?.focus({ preventScroll: props.distributorMobile })
    }
    if (farmerSheetOpen.value) {
      farmerSheetOpen.value = false
      document.getElementById('main-content')?.focus({ preventScroll: props.distributorMobile })
    }
    if (accountMenu.value) accountMenu.value.open = false
  },
)

function closeMobileMenu() {
  if (!mobileMenuOpen.value) return
  mobileMenuOpen.value = false
  const toggle = usesDrawer.value ? drawerTrigger.value : mobileToggle.value
  toggle?.focus()
}

async function openDistributorNavigation(event: Event) {
  drawerTrigger.value = event.currentTarget instanceof HTMLElement ? event.currentTarget : distributorToggle.value
  mobileMenuOpen.value = true
  await nextTick()
  sidebar.value?.querySelector<HTMLElement>('.distributor-drawer-close')?.focus()
}

function keepDrawerFocus(event: KeyboardEvent) {
  if (!usesDrawer.value || !mobileMenuOpen.value || !distributorToggle.value?.getClientRects().length) return
  const items = sidebar.value?.querySelectorAll<HTMLElement>('.navbar-inner button, .navbar-inner a[href]')
  if (!items?.length) return
  const first = items[0]
  const last = items[items.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first?.focus()
  }
}

function closeAccountMenu(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && accountMenu.value?.contains(event.relatedTarget))
    return
  if (accountMenu.value) accountMenu.value.open = false
}

function dismissAccountMenu(event: KeyboardEvent) {
  if (!accountMenu.value?.open) return
  event.preventDefault()
  accountMenu.value.open = false
  accountToggle.value?.focus()
}

const isTransporter = computed(() => authStore.user?.role === 'TRANSPORTER')
const isDistributor = computed(() => authStore.user?.role === 'DISTRIBUTOR')
const isAdmin = computed(() => authStore.user?.role === 'ADMIN')
const usesDrawer = computed(() => isDistributor.value || isFarmer.value || isAdmin.value)
const isAuthenticated = computed(() => authStore.isAuthenticated)
const showNavbar = computed(() => !['login', 'register'].includes(String(route.name)))
const initials = computed(() => {
  const name = authStore.fullName !== 'Khách' ? authStore.fullName : ''
  return name
    .split(/\s+/)
    .map((word) => word[0])
    .slice(-2)
    .join('')
    .toUpperCase()
})
const employee = computed(() => isFarmer.value && activeOrg.value?.role === 'EMPLOYEE')
const navigation = computed(() => {
  if (isFarmer.value) {
    const items = farmingNavigation(activeOrg.value)
    return items.map((item, index) => ({
      ...item,
      group: index === 0 ? 'Không gian làm việc' : item.group !== items[index - 1]?.group ? item.group : undefined,
      active: matchesFarmingRoute(item.name, String(route.name), route.query),
    }))
  }
  if (authStore.user?.role === 'ADMIN') {
    return adminNavigation.map(item => ({ ...item, active: route.name === item.name }))
  }
  return [
    { name: authStore.user?.role === 'DISTRIBUTOR' ? 'distributor-overview' : 'home', label: 'Tổng quan', icon: 'dashboard', group: 'Không gian làm việc', active: ['home', 'distributor-overview'].includes(String(route.name)) },
    ...(authStore.user?.role === 'TRANSPORTER'
      ? [
          {
            name: 'transports',
            label: 'Vận chuyển',
            group: 'Quản lý nghiệp vụ',
            icon: 'local_shipping',
            active: route.name === 'transports',
          },
        ]
      : []),
    ...(authStore.user?.role === 'DISTRIBUTOR'
      ? [
          {
            name: 'receipts',
            label: 'Hàng nhận',
            group: 'Quản lý nghiệp vụ',
            icon: 'inventory_2',
            active: route.name === 'receipts' || (route.name === 'receipt-detail' && route.query.source !== 'packaging'),
          },
          { name: 'distributor-packaging', label: 'Đóng gói & kiểm định', icon: 'fact_check',
            active: route.name === 'distributor-packaging' || (route.name === 'receipt-detail' && route.query.source === 'packaging') },
          { name: 'distributor-qr', label: 'Danh sách mã QR', icon: 'qr_code_2', group: 'Quản lý mã QR',
            active: ['distributor-qr', 'distributor-qr-detail'].includes(String(route.name)) },
          { name: 'distributor-labels', label: 'In nhãn sản phẩm', icon: 'print', active: route.name === 'distributor-labels' },
        ]
      : []),
  ]
})
const productionNames = ['farms', 'farm-ponds', 'farm-batches']
const farmerPrimaryNames = ['home', 'farm-logs', 'farm-harvest']
const farmerProduction = computed(() => navigation.value.filter(item => productionNames.includes(item.name)))
const farmerMore = computed(() => navigation.value.filter(item => ![...productionNames, ...farmerPrimaryNames].includes(item.name)))
const farmerLotsInHarvest = computed(() => Boolean(farmerTab('farm-harvest')) && (route.name === 'lots' || route.name === 'lot-report'))
function farmerTab(name: string) {
  return navigation.value.find(item => item.name === name)
}
const pageTitles: Record<string, string> = {
  home: 'Tổng quan',
  organizations: 'Thông tin đơn vị',
  'org-profile': 'Hồ sơ đơn vị',
  'org-staff': 'Nhân viên',
  'org-staff-detail': 'Chi tiết nhân viên',
  'personal-profile': 'Hồ sơ cá nhân',
  'farm-transport': 'Vận chuyển',
  'farm-ponds': 'Ao nuôi',
  'farm-batches': 'Vụ nuôi',
  'farm-logs': 'Nhật ký nuôi',
  'farm-harvest': 'Thu hoạch & Lô hàng',
  farms: 'Cơ sở nuôi',
  'farm-detail': 'Chi tiết cơ sở',
  'pond-detail': 'Chi tiết ao',
  ponds: 'Ao nuôi',
  'pond-batches': 'Vụ nuôi',
  'farming-logs': 'Nhật ký nuôi',
  transports: 'Vận chuyển',
  receipts: 'Hàng nhận',
  'receipt-detail': 'Chi tiết chuyến hàng',
  'distributor-overview': 'Tổng quan',
  'distributor-packaging': 'Đóng gói & kiểm định',
  'distributor-qr': 'Danh sách mã QR',
  'distributor-qr-detail': 'Chi tiết mã QR',
  'distributor-labels': 'In nhãn sản phẩm',
  lots: 'Tìm kiếm lô hàng',
  production: 'Thống kê sản lượng',
  'lot-report': 'Báo cáo truy xuất',
  ...Object.fromEntries(adminNavigation.map(item => [item.name, item.label])),
}
const farmRoutes = ['farms', 'ponds', 'pond-batches', 'farming-logs']
const breadcrumbs = computed(() => {
  const current = String(route.name)
  if (isAdmin.value) {
    return [
      ...(current === 'admin-overview' ? [] : [{ name: 'admin-overview', label: 'Quản trị', params: {} }]),
      { name: current, label: pageTitles[current], params: {} },
    ]
  }
  if (isDistributor.value) {
    const parent = current === 'distributor-qr-detail' ? 'distributor-qr' : current === 'receipt-detail'
      ? route.query.source === 'packaging' ? 'distributor-packaging' : 'receipts' : undefined
    return [...(parent ? [{ name: parent, label: pageTitles[parent], params: {} }] : []),
      { name: current, label: pageTitles[current], params: {} }]
  }
  const index = farmRoutes.indexOf(current)
  const names = current === 'farm-detail' ? ['farms', current]
    : current === 'pond-detail' ? ['farms', 'ponds', current]
      : index < 0 ? [current] : farmRoutes.slice(0, index + 1)
  const { farmId, pondId, orgId } = route.params
  if (isFarmer.value) {
    const currentLabel = current === 'home' && (!activeOrg.value || employee.value) ? 'Việc của tôi'
      : current === 'pond-batches' && route.query.harvest ? route.query.view === 'lots' ? 'Vận chuyển' : 'Thu hoạch'
        : pageTitles[current]
    const crumbs = []
    if (typeof farmId === 'string') {
      crumbs.push({ name: employee.value ? 'farm-ponds' : 'farms', label: employee.value ? 'Ao được giao' : 'Cơ sở nuôi', params: {} })
      const farm = activeOrg.value?.farms.find(item => item.id === farmId)
      if (farm && current !== 'farm-detail' && !employee.value) crumbs.push({ name: 'farm-detail', label: farm.name, params: { farmId } })
      const pond = activeOrg.value?.ponds.find(item => item.pondId === pondId && item.farmId === farmId)
      if (pond && current !== 'pond-detail') crumbs.push({ name: 'pond-detail', label: pond.name, params: { farmId, pondId } })
    } else if (current === 'org-profile' || current === 'org-staff') {
      crumbs.push({ name: 'organizations', label: 'Thông tin đơn vị', params: {} })
    } else if (current === 'org-staff-detail' && typeof orgId === 'string') {
      crumbs.push({ name: 'org-staff', label: 'Nhân viên', params: { orgId } })
    } else if (current === 'lot-report') {
      crumbs.push({ name: 'lots', label: 'Lô thu hoạch', params: {} })
    }
    return [...crumbs, { name: current, label: currentLabel, params: {} }]
  }
  return names.map((name) => ({
    name,
    label: isTransporter.value && name === 'home' ? 'Tổng quan vận chuyển' : pageTitles[name],
    params: name === 'ponds' ? { farmId } : name === 'pond-batches' ? { farmId, pondId } : {},
  }))
})
const mobileParent = computed(() => {
  if (route.name === 'ponds' && employee.value && activeOrg.value?.farms.length === 1) return undefined
  return breadcrumbs.value.at(-2)
})
const roleName = computed(() => activeOrg.value
  ? organizationRoleLabels[activeOrg.value.role] : authStore.user?.role ? ROLE_LABELS[authStore.user.role] : '')

async function handleLogout() {
  if (accountMenu.value) accountMenu.value.open = false
  try {
    await authStore.logout()
  } catch {
    /* Local session cleanup is guaranteed even if the server is unreachable. */
  } finally {
    await router.push({ name: 'home' })
  }
}

async function handleHome() {
  if (authStore.isAuthenticated) {
    await authStore.fetchMe()
  }
  router.push({ name: 'home' })
}
</script>

<template>
  <header
    v-if="showNavbar"
    ref="sidebar"
    class="app-navbar"
    @keydown.esc="closeMobileMenu"
    @keydown.tab="keepDrawerFocus"
    :class="{
      'workspace-sidebar': isAuthenticated,
      'is-distributor': usesDrawer,
      'is-admin': isAdmin,
      'is-farmer': isFarmer,
      'is-collapsed': collapsed,
      'menu-open': mobileMenuOpen,
    }"
  >
    <button v-if="usesDrawer && mobileMenuOpen" class="distributor-drawer-backdrop" type="button"
      aria-label="Đóng điều hướng" tabindex="-1" @click="closeMobileMenu" />
    <div class="navbar-inner" :class="{ 'distributor-drawer': usesDrawer }">
      <button
        type="button"
        class="brand"
        aria-label="Thủy sản Xanh — Trang chủ"
        title="Thủy sản Xanh — Trang chủ"
        @click="handleHome"
      >
        <span class="brand-badge" aria-hidden="true">
          <img src="/logo.png" alt="" width="40" height="40" />
        </span>
        <span class="brand-text">
          <strong>Thủy sản Xanh</strong>
          <small>Truy xuất nguồn gốc</small>
        </span>
      </button>
      <button v-if="usesDrawer" type="button" class="distributor-drawer-close" aria-label="Đóng điều hướng" @click="closeMobileMenu">
        <va-icon name="close" size="20px" aria-hidden="true" />
      </button>

      <button
        v-if="isAuthenticated && !usesDrawer"
        ref="mobileToggle"
        type="button"
        class="mobile-menu-toggle"
        aria-controls="workspace-navigation"
        :aria-expanded="mobileMenuOpen"
        @click="mobileMenuOpen = !mobileMenuOpen"
      >
        <va-icon :name="mobileMenuOpen ? 'close' : 'menu'" aria-hidden="true" />
        <span>Điều hướng</span>
      </button>
      <button v-if="isAuthenticated && mobileMenuOpen && !usesDrawer" class="mobile-nav-backdrop" type="button"
        aria-label="Đóng điều hướng" tabindex="-1" @click="closeMobileMenu" />
      <nav
        v-if="isAuthenticated"
        id="workspace-navigation"
        class="navbar-links"
        aria-label="Điều hướng chính"
      >
        <template v-for="item in navigation" :key="item.name">
          <span v-if="item.group" class="nav-group-label">{{ item.group }}</span>
          <router-link
            class="nav-link"
            :class="{ active: item.active }"
            :aria-current="route.name === item.name ? 'page' : item.active ? 'location' : undefined"
            :aria-label="item.label"
            :title="item.label"
            :to="{ name: item.name, params: 'orgId' in item ? { orgId: String(item.orgId) }
              : isAdmin && item.name === 'admin-farming' ? { level: '', id: '' }
                : isAdmin && ['admin-units', 'admin-trace'].includes(item.name) ? { id: '' } : {} }"
            @click="route.name === item.name && closeMobileMenu()"
          >
            <va-icon :name="item.icon" size="20px" aria-hidden="true" />
            <span class="nav-label">{{ item.label }}</span>
          </router-link>
        </template>
      </nav>

      <div v-if="isAuthenticated" class="workspace-identity">
        <va-icon :name="isAdmin ? 'admin_panel_settings' : isTransporter ? 'local_shipping' : 'domain'" aria-hidden="true" />
        <div>
          <span>{{ roleName }}</span
          ><strong>{{ isTransporter ? authStore.fullName : orgName || authStore.fullName }}</strong>
        </div>
      </div>

      <div v-if="isFarmer" class="farmer-sidebar-art" aria-hidden="true" />

      <div v-if="!isAuthenticated" class="navbar-actions">
        <va-button preset="secondary" size="small" @click="router.push({ name: 'login' })"
          >Đăng nhập</va-button
        >
        <va-button size="small" @click="router.push({ name: 'register' })">Đăng ký</va-button>
      </div>
    </div>
  </header>
  <header v-if="showNavbar && isAuthenticated" class="workspace-topbar" :class="{ 'is-distributor': usesDrawer, 'farmer-topbar': isFarmer, 'is-admin': isAdmin }">
    <div class="topbar-leading">
      <button v-if="(isDistributor && !distributorMobile) || isAdmin" ref="distributorToggle" type="button" class="distributor-mobile-toggle sidebar-toggle"
        :aria-label="isAdmin ? 'Mở điều hướng Admin' : 'Mở điều hướng'" :aria-expanded="mobileMenuOpen" aria-controls="workspace-navigation" @click="openDistributorNavigation">
        <va-icon name="menu" size="22px" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="sidebar-toggle"
        :aria-label="collapsed ? 'Mở rộng thanh menu' : 'Thu gọn thanh menu'"
        :title="collapsed ? 'Mở rộng thanh menu' : 'Thu gọn thanh menu'"
        :aria-expanded="!collapsed"
        aria-controls="workspace-navigation"
        @click="emit('toggle-sidebar')"
      >
        <va-icon :name="collapsed ? 'menu_open' : 'menu'" size="22px" aria-hidden="true" />
      </button>
      <RouterLink v-if="isFarmer && mobileParent" class="farmer-mobile-back" :aria-label="'Về ' + mobileParent.label"
        :to="{ name: mobileParent.name, params: mobileParent.params }">
        <VaIcon name="arrow_back" aria-hidden="true" />
      </RouterLink>
      <RouterLink v-else-if="isFarmer || transporterMobile || distributorMobile" class="farmer-mobile-brand" :to="{ name: 'home' }" aria-label="Thủy sản Xanh — Trang chủ">
        <img src="/logo.png" alt="" width="32" height="32" />
        <span v-if="distributorMobile"><strong>Thủy sản Xanh</strong><small>Nhà phân phối</small></span>
      </RouterLink>
      <nav class="breadcrumbs" aria-label="Vị trí hiện tại">
        <ol>
          <li v-if="isDistributor && route.name !== 'distributor-overview'" class="distributor-home-crumb">
            <RouterLink :to="{ name: 'distributor-overview' }" aria-label="Tổng quan"><va-icon name="home" size="20px" aria-hidden="true" /></RouterLink>
          </li>
          <li v-for="(item, index) in breadcrumbs" :key="item.name">
            <strong v-if="index === breadcrumbs.length - 1" aria-current="page">{{
              item.label
            }}</strong>
            <router-link v-else :to="{ name: item.name, params: item.params }">{{
              item.label
            }}</router-link>
          </li>
        </ol>
      </nav>
    </div>
    <label v-if="organizations.memberships.length > 1" class="organization-switcher">
      <select :value="organizations.activeId" aria-label="Đơn vị đang làm việc" @change="switchOrganization">
        <option v-for="item in organizations.memberships" :key="item.organizationId" :value="item.organizationId">
          {{ item.organizationName }} · {{ organizationRoleLabels[item.role] }}
        </option>
      </select>
    </label>
    <details
      ref="accountMenu"
      class="account-menu"
      @focusout="closeAccountMenu"
      @keydown.esc="dismissAccountMenu"
    >
      <summary ref="accountToggle" :aria-label="`Tài khoản · ${authStore.fullName}`">
        <span class="user-avatar" aria-hidden="true">{{ initials || '·' }}</span>
        <span v-if="isAdmin" class="account-label account-label--distributor">
          <strong>{{ authStore.fullName }}</strong><small>Quản trị hệ thống</small>
        </span>
        <span v-else-if="isDistributor" class="account-label account-label--distributor">
          <strong>{{ orgName || authStore.fullName }}</strong>
          <small>{{ authStore.fullName }}</small>
        </span>
        <span v-else class="account-label">{{ authStore.fullName }}</span>
        <va-icon name="expand_more" size="18px" aria-hidden="true" />
      </summary>
      <div class="account-popover">
        <strong>{{ authStore.fullName }}</strong>
        <span v-if="roleName">{{ roleName }}</span>
        <span v-if="orgName">{{ orgName }}</span>
        <span v-if="authStore.user?.email">{{ authStore.user.email }}</span>
        <RouterLink :to="{ name: 'personal-profile' }" class="account-logout">
          <va-icon name="person" size="18px" aria-hidden="true" /> Hồ sơ cá nhân
        </RouterLink>
        <RouterLink v-if="employee" :to="{ name: 'organizations' }" class="account-logout">
          <va-icon name="domain" size="18px" aria-hidden="true" /> Nơi làm việc
        </RouterLink>
        <button type="button" class="account-logout" @click="handleLogout">
          <va-icon name="logout" size="18px" aria-hidden="true" /> Đăng xuất
        </button>
      </div>
    </details>
  </header>
  <nav v-if="showNavbar && isAuthenticated && (isFarmer || transporterMobile || distributorMobile)" class="farmer-bottom-nav" aria-label="Điều hướng nhanh">
    <template v-if="distributorMobile">
      <RouterLink v-for="item in navigation.filter(item => item.name !== 'distributor-labels')" :key="item.name"
        :to="{ name: item.name }" :class="{ active: item.active && !farmerSheetOpen }"
        :aria-current="item.active ? 'location' : undefined">
        <VaIcon :name="item.name === 'distributor-packaging' ? 'inventory' : item.icon" aria-hidden="true" />
        <span>{{ item.name === 'distributor-packaging' ? 'Đóng gói' : item.name === 'distributor-qr' ? 'QR' : item.label }}</span>
      </RouterLink>
    </template>
    <RouterLink v-else :to="{ name: 'home' }" :class="{ active: route.name === 'home' }">
      <VaIcon name="dashboard" aria-hidden="true" /><span>Tổng quan</span>
    </RouterLink>
    <template v-if="transporterMobile">
      <RouterLink :to="{ name: 'transports' }" :class="{ active: route.name === 'transports' && !transportHistory }"
        :aria-current="route.name === 'transports' && !transportHistory ? 'page' : undefined">
        <VaIcon name="local_shipping" aria-hidden="true" /><span>Vận chuyển</span>
      </RouterLink>
      <RouterLink :to="{ name: 'transports', query: { tab: 'history' } }" :class="{ active: transportHistory }"
        :aria-current="transportHistory ? 'page' : undefined">
        <VaIcon name="history" aria-hidden="true" /><span>Lịch sử</span>
      </RouterLink>
    </template>
    <button v-if="isFarmer && farmerProduction.length" type="button" aria-haspopup="dialog" :aria-expanded="farmerSheet === 'production'"
      :class="{ active: farmerProduction.some(item => item.active) }" @click="farmerSheet = 'production'">
      <VaIcon name="layers" aria-hidden="true" /><span>Sản xuất</span>
    </button>
    <RouterLink v-if="farmerTab('farm-logs')" :to="{ name: 'farm-logs' }"
      :class="{ active: farmerTab('farm-logs')?.active }" :aria-current="farmerTab('farm-logs')?.active ? 'page' : undefined">
      <VaIcon name="edit_note" aria-hidden="true" /><span>Nhật ký</span>
    </RouterLink>
    <RouterLink v-if="farmerTab('farm-harvest')" :to="{ name: 'farm-harvest' }"
      :class="{ active: farmerTab('farm-harvest')?.active || farmerLotsInHarvest }"
      :aria-current="farmerLotsInHarvest ? 'location' : farmerTab('farm-harvest')?.active ? 'page' : undefined">
      <VaIcon name="agriculture" aria-hidden="true" /><span>Thu hoạch</span>
    </RouterLink>
    <button type="button" aria-haspopup="dialog" :aria-expanded="farmerSheet === 'more'"
      :aria-current="distributorMobile && ['distributor-labels', 'personal-profile'].includes(String(route.name)) ? 'location' : undefined"
      :class="{ active: route.name === 'personal-profile' || ((transporterMobile || distributorMobile) && farmerSheetOpen) || (distributorMobile && route.name === 'distributor-labels') || (isFarmer && !farmerLotsInHarvest && farmerMore.some(item => item.active)) }" @click="farmerSheet = 'more'">
      <VaIcon name="more_horiz" aria-hidden="true" /><span>Thêm</span>
    </button>
  </nav>
  <FarmingDialog v-if="showNavbar && isAuthenticated && (isFarmer || transporterMobile || distributorMobile)" v-model="farmerSheetOpen" class="farmer-nav-sheet"
    :title="farmerSheet === 'production' ? 'Sản xuất' : 'Thêm'">
    <div v-if="transporterMobile || distributorMobile" class="transporter-account">
      <span class="user-avatar" aria-hidden="true">{{ initials || '·' }}</span>
      <div>
        <strong>{{ authStore.fullName }}</strong>
        <small>{{ roleName }}</small>
        <small v-if="distributorMobile && orgName">{{ orgName }}</small>
        <small v-if="authStore.user?.email">{{ authStore.user.email }}</small>
      </div>
    </div>
    <nav :aria-label="farmerSheet === 'production' ? 'Sản xuất' : 'Chức năng khác'">
      <RouterLink v-for="item in (distributorMobile ? navigation.filter(item => item.name === 'distributor-labels') : transporterMobile ? [] : farmerSheet === 'production' ? farmerProduction : farmerMore)" :key="item.name"
        :class="{ active: item.active }" :aria-current="item.active ? 'page' : undefined"
        :to="{ name: item.name, params: 'orgId' in item ? { orgId: String(item.orgId) } : {} }" @click="farmerSheetOpen = false">
        <VaIcon :name="item.icon" aria-hidden="true" />{{ item.label }}<VaIcon name="chevron_right" aria-hidden="true" />
      </RouterLink>
      <RouterLink v-if="farmerSheet === 'more'" :to="{ name: 'personal-profile' }" @click="farmerSheetOpen = false">
        <VaIcon name="person" aria-hidden="true" />Hồ sơ cá nhân<VaIcon name="chevron_right" aria-hidden="true" />
      </RouterLink>
      <button v-if="transporterMobile || distributorMobile" type="button" class="account-logout" @click="farmerSheetOpen = false; handleLogout()">
        <VaIcon name="logout" aria-hidden="true" /> Đăng xuất
      </button>
    </nav>
    <label v-if="isFarmer && farmerSheet === 'more' && organizations.memberships.length > 1">
      Đơn vị đang làm việc
      <select :value="organizations.activeId" @change="switchOrganization($event); farmerSheetOpen = false">
        <option v-for="item in organizations.memberships" :key="item.organizationId" :value="item.organizationId">
          {{ item.organizationName }} · {{ organizationRoleLabels[item.role] }}
        </option>
      </select>
    </label>
    <template #actions><VaButton preset="secondary" @click="farmerSheetOpen = false">Đóng</VaButton></template>
  </FarmingDialog>
</template>

<style scoped>
.organization-switcher { min-width: 0; margin-inline-start: auto; }
.farmer-bottom-nav { display: none; }
.organization-switcher select { max-width: min(230px, 32vw); min-height: 40px; text-overflow: ellipsis; color: var(--app-ink); background: var(--app-surface); border: 1px solid var(--app-line); border-radius: var(--app-control-radius); padding-inline: .5rem; font: inherit; }
@media (max-width: 530px) {
  .organization-switcher select { max-width: min(175px, 32vw); }
}
.app-navbar {
  position: sticky;
  top: 0;
  z-index: 100;
  border-bottom: 1px solid var(--app-line);
  background: var(--app-surface);
}
.navbar-inner {
  display: flex;
  align-items: center;
  gap: var(--app-space-3);
  width: min(100%, 1280px);
  margin: 0 auto;
  padding: var(--app-space-3) clamp(12px, 3vw, 32px);
}
.brand {
  display: flex;
  align-items: center;
  gap: var(--app-space-2);
  padding: 0;
  border: 0;
  background: none;
  text-align: left;
  cursor: pointer;
}
.brand-badge,
.user-avatar {
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: var(--app-control-height);
  height: var(--app-control-height);
  border-radius: var(--app-control-radius);
  background: var(--app-primary);
  color: white;
}
.brand-badge img { display: block; width: 100%; height: 100%; object-fit: contain; border-radius: inherit; }
.brand-text {
  display: grid;
  line-height: 1.3;
}
.brand-text strong {
  font-size: 15px;
  font-weight: 750;
}
.brand-text small {
  color: var(--app-muted);
  font-size: 12px;
}
.navbar-actions {
  display: flex;
  align-items: center;
  gap: var(--app-space-2);
  margin-left: auto;
}
.navbar-links {
  display: flex;
  gap: var(--app-space-2);
}
.nav-group-label {
  padding: 0 14px;
  margin: 24px 0 4px;
  color: var(--app-sidebar-text);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.02em;
}
.nav-group-label:first-child {
  margin-top: 0;
}
.workspace-identity {
  display: none;
}
.nav-link {
  display: flex;
  align-items: center;
  gap: var(--app-space-3);
  min-height: var(--app-control-height);
  padding: 8px 14px;
  border-radius: var(--app-control-radius);
  color: var(--app-primary-dark);
  font-weight: 650;
}
.nav-link:hover,
.nav-link.active {
  background: var(--app-primary-soft);
}
.workspace-topbar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--app-space-3);
  min-height: var(--app-header-height);
  margin-left: var(--sidebar-width, var(--app-sidebar-width));
  padding: 10px clamp(16px, 3vw, 32px);
  border-bottom: 1px solid var(--app-line);
  background: var(--app-surface);
}
.topbar-leading {
  display: flex;
  align-items: center;
  gap: var(--app-space-4);
  min-width: 0;
}
.breadcrumbs ol {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 8px;
  padding: 0;
  margin: 0;
  list-style: none;
}
.breadcrumbs li {
  overflow-wrap: anywhere;
}
.breadcrumbs li + li::before {
  content: '/';
  margin-right: 8px;
  color: var(--app-muted);
}
.breadcrumbs a {
  color: var(--app-primary-dark);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.sidebar-toggle,
.mobile-menu-toggle {
  display: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex-shrink: 0;
  min-width: 44px;
  min-height: var(--app-control-height);
  padding: 0 10px;
  border: 1px solid var(--app-line);
  border-radius: var(--app-control-radius);
  background: var(--app-surface);
  color: var(--app-primary-dark);
  cursor: pointer;
}
.sidebar-toggle:hover,
.mobile-menu-toggle:hover {
  background: var(--app-primary-soft);
}
.account-menu {
  position: relative;
  min-width: 0;
  flex-shrink: 0;
}
.account-menu > summary {
  display: flex;
  align-items: center;
  gap: var(--app-space-2);
  min-height: var(--app-control-height);
  max-width: 220px;
  padding: 4px 8px 4px 4px;
  border-radius: var(--app-control-radius);
  cursor: pointer;
  list-style: none;
}
.account-menu > summary::-webkit-details-marker {
  display: none;
}
.account-menu > summary:hover,
.account-menu[open] > summary {
  background: var(--app-primary-soft);
}
.user-avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  font-size: 12px;
  font-weight: 750;
}
.account-label {
  font-weight: 650;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.account-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  display: grid;
  gap: 4px;
  width: min(260px, calc(100vw - 32px));
  padding: var(--app-space-3);
  border: 1px solid var(--app-line);
  border-radius: var(--app-radius);
  background: var(--app-surface);
  box-shadow: var(--app-shadow);
  overflow-wrap: anywhere;
}
.account-popover > span {
  color: var(--app-muted);
  font-size: 13px;
}
.account-logout {
  display: flex;
  align-items: center;
  gap: var(--app-space-2);
  min-height: var(--app-control-height);
  padding: 8px 0 0;
  margin-top: 4px;
  border: 0;
  border-top: 1px solid var(--app-line);
  background: none;
  color: var(--app-primary-dark);
  cursor: pointer;
}
.account-logout:hover {
  text-decoration: underline;
}

@media (min-width: 1024px) {
  .sidebar-toggle {
    display: inline-flex;
  }
  .workspace-sidebar {
    position: fixed;
    inset: 0 auto 0 0;
    width: var(--sidebar-width, var(--app-sidebar-width));
    overflow-y: auto;
    border: 0;
    background: linear-gradient(165deg, var(--app-sidebar), #07515e 110%);
    color: white;
  }
  .workspace-sidebar .navbar-inner {
    flex-direction: column;
    align-items: stretch;
    min-height: 100dvh;
    gap: 36px;
    padding: 24px 16px;
  }
  .workspace-identity {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    margin-top: auto;
    padding: 20px 8px 0;
    border-top: 1px solid var(--app-divider);
    color: var(--app-sidebar-text);
  }
  .workspace-identity div {
    min-width: 0;
    display: grid;
    gap: 6px;
    overflow-wrap: anywhere;
  }
  .workspace-identity span {
    font-size: 12px;
  }
  .workspace-identity strong {
    color: white;
    font-size: 13px;
    font-weight: 500;
  }
  .workspace-sidebar .brand {
    padding: 4px 8px;
  }
  .workspace-sidebar .brand-text small,
  .workspace-sidebar .nav-link {
    color: var(--app-sidebar-text);
  }
  .workspace-sidebar .navbar-links {
    flex-direction: column;
  }
  .workspace-sidebar .nav-link:hover {
    background: var(--app-divider);
    color: white;
  }
  .workspace-sidebar .nav-link.active {
    background: var(--app-accent);
    color: var(--app-sidebar);
  }
  .workspace-sidebar :is(a, button):focus-visible {
    outline-color: var(--app-accent);
  }
  .workspace-sidebar.is-collapsed .navbar-inner {
    padding-inline: 12px;
  }
  .workspace-sidebar.is-collapsed
    :is(.brand-text, .nav-label, .nav-group-label, .workspace-identity) {
    display: none;
  }
  .workspace-sidebar.is-collapsed :is(.brand, .nav-link) {
    justify-content: center;
    padding-inline: 0;
  }
}
.mobile-nav-backdrop { display: none; }
@media (max-width: 1023px) {
  .workspace-sidebar { z-index: 110; }
  .workspace-sidebar.menu-open .mobile-nav-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    border: 0;
    background: rgb(7 28 36 / 38%);
  }
  .workspace-sidebar.menu-open .mobile-menu-toggle {
    position: relative;
    z-index: 1;
    background: var(--app-primary-soft);
  }
  .workspace-sidebar.menu-open .navbar-links {
    display: flex;
    position: fixed;
    inset: var(--app-header-height) auto 0 0;
    width: min(300px, 85vw);
    flex-flow: column nowrap;
    align-items: stretch;
    overflow-y: auto;
    padding: var(--app-space-4);
    border: 0;
    background: var(--app-sidebar);
  }
  .workspace-sidebar.menu-open .nav-group-label { display: block; }
  .workspace-sidebar .nav-link { color: var(--app-sidebar-text); }
  .workspace-sidebar .nav-link:hover { background: var(--app-divider); color: white; }
  .workspace-sidebar .nav-link.active {
    color: var(--app-sidebar);
    background: var(--app-accent);
  }
  .workspace-sidebar .nav-link:focus-visible { outline-color: var(--app-accent); }

  .workspace-sidebar {
    position: relative;
  }
  .nav-group-label {
    display: none;
  }
  .workspace-topbar {
    margin-left: 0;
    transition: none;
  }
  .navbar-inner {
    flex-wrap: wrap;
  }
  .workspace-sidebar:not(.menu-open) .navbar-links {
    display: none;
  }
  .navbar-links {
    width: 100%;
    flex-wrap: wrap;
    padding-top: 8px;
    border-top: 1px solid var(--app-line);
  }
  .mobile-menu-toggle {
    display: inline-flex;
    margin-left: auto;
  }
}
@media (max-width: 600px) {
  .workspace-topbar {
    min-height: 58px;
    font-size: 12px;
  }
  .account-label {
    display: none;
  }
  .navbar-actions {
    gap: 4px;
  }
  .brand-text strong {
    font-size: 14px;
  }
  .brand-text small {
    font-size: 11px;
  }
}
.app-navbar.is-distributor {
  scrollbar-width: none;
  background: linear-gradient(160deg, var(--app-sidebar) 32%, var(--dist-sidebar-end));
}
.app-navbar.is-distributor .navbar-inner {
  position: relative;
  justify-content: flex-start;
  gap: 24px;
  padding: 24px 14px 160px;
  isolation: isolate;
}
.app-navbar.is-distributor .navbar-inner::after {
  position: absolute;
  z-index: -1;
  inset: auto 0 0;
  height: min(265px, 28vh);
  background: url('../assets/distributor-sidebar.svg') center bottom / 100% auto no-repeat;
  pointer-events: none;
  content: '';
}
.distributor-mobile-toggle.sidebar-toggle,
.distributor-drawer-backdrop,
.distributor-drawer-close { display: none; }
.app-navbar.is-distributor::-webkit-scrollbar { display: none; }
.app-navbar.is-distributor .brand-badge { border-radius: 11px; }
.app-navbar.is-distributor .brand-text strong { color: #fff; }
.app-navbar.is-distributor .brand-text small { color: var(--app-sidebar-text); }
.app-navbar.is-distributor .nav-link { color: var(--app-sidebar-text); min-height: 46px; border-radius: 10px; padding-inline: 11px; font-size: 13px; }
.app-navbar.is-distributor .nav-link.active {
  color: #fff;
  background: linear-gradient(110deg, var(--app-primary-dark), var(--dist-sidebar-active));
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 9%);
}
.app-navbar.is-distributor .nav-link:hover:not(.active) {
  color: #fff;
  background: rgb(255 255 255 / 8%);
}
.app-navbar.is-distributor .nav-link.active :deep(.va-icon) { color: #fff; }
.app-navbar.is-farmer .nav-link.active {
  color: #064e45;
  background: var(--app-accent);
}
.app-navbar.is-farmer .nav-link.active :deep(.va-icon) { color: inherit; }
.workspace-topbar.is-distributor {
  min-height: var(--app-header-height);
  background: var(--app-surface);
}
.workspace-topbar.is-distributor .sidebar-toggle {
  width: 44px;
  height: 44px;
  color: var(--app-primary-dark);
  box-shadow: var(--app-shadow);
}
.workspace-topbar.is-distributor .user-avatar { color: #fff; background: var(--app-primary-dark); }
.workspace-topbar.is-distributor .breadcrumbs a { color: var(--app-primary-dark); }
.workspace-topbar.is-distributor .account-label--distributor {
  display: grid;
  gap: 1px;
  line-height: 1.25;
  max-width: 220px;
}
.account-label--distributor strong,
.account-label--distributor small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.account-label--distributor strong { font-size: 13px; }
.account-label--distributor small { color: var(--app-muted); font-size: 11px; font-weight: 450; }
@media (min-width: 1024px) {
  .app-navbar.is-distributor .brand { gap: 10px; padding-inline: 5px; }
  .app-navbar.is-distributor .navbar-links { gap: 4px; }
  .app-navbar.is-distributor .nav-group-label { margin: 14px 0 4px; padding-inline: 10px; }
  .app-navbar.is-distributor .workspace-identity { margin-top: 0; padding-top: 16px; }
  .app-navbar.is-distributor.is-collapsed .navbar-inner { padding-inline: 12px; }
  .app-navbar.is-distributor.is-collapsed :is(.brand, .nav-link) { padding-inline: 0; }
}
@media (max-width: 1023px) {
  .app-navbar.is-distributor { display: none; }
  .app-navbar.is-distributor.menu-open { display: block; position: fixed; inset: 0; background: transparent; }
  .distributor-drawer-backdrop { display: block; position: absolute; inset: 0; border: 0; background: rgb(7 28 36 / 52%); }
  .app-navbar.is-distributor .navbar-inner {
    width: min(310px, 88vw);
    height: 100dvh;
    flex-flow: column nowrap;
    align-items: stretch;
    overflow-y: auto;
    background: linear-gradient(160deg, var(--app-sidebar) 32%, var(--dist-sidebar-end));
  }
  .app-navbar.is-distributor.menu-open .navbar-links {
    position: static;
    width: auto;
    flex: 0 0 auto;
    padding: 0;
    overflow: visible;
    background: none;
  }
  .app-navbar.is-distributor .nav-group-label { color: var(--app-sidebar-text); padding-inline: 10px; }
  .app-navbar.is-distributor .workspace-identity { display: flex; gap: 12px; color: var(--app-sidebar-text); padding: 12px 10px; border-top: 1px solid var(--app-divider); }
  .app-navbar.is-distributor .workspace-identity div { display: grid; overflow-wrap: anywhere; }
  .app-navbar.is-distributor .workspace-identity strong { color: white; }
  .distributor-drawer-close {
    display: grid;
    place-items: center;
    position: absolute;
    top: 26px;
    right: 12px;
    width: 44px;
    height: 44px;
    border: 1px solid var(--app-divider);
    border-radius: 10px;
    color: white;
    background: var(--app-sidebar);
  }
  .app-navbar.is-distributor .brand { padding-inline-end: 47px; }
  .distributor-mobile-toggle.sidebar-toggle { display: inline-flex; }
}
@media (max-width: 600px) {
  .workspace-topbar.is-distributor .account-label--distributor { display: none; }
}
.app-navbar.is-admin {
  color: var(--app-ink);
  background: var(--app-surface);
  border-inline-end: 1px solid var(--app-line);
}
.app-navbar.is-admin .navbar-inner { gap: 25px; }
.app-navbar.is-admin .navbar-inner::after { display: none; }
.app-navbar.is-admin .brand-text strong,
.app-navbar.is-admin .workspace-identity strong { color: var(--app-ink); font-weight: 700; }
.app-navbar.is-admin :is(.brand-text small, .nav-group-label, .workspace-identity) { color: var(--app-muted); }
.app-navbar.is-admin .nav-group-label { font-size: 11px; font-weight: 650; letter-spacing: 0; }
.app-navbar.is-admin .nav-link { color: var(--app-ink); min-height: 44px; font-weight: 550; }
.app-navbar.is-admin .nav-link :deep(.va-icon) { color: var(--app-muted); }
.app-navbar.is-admin .nav-link:hover:not(.active) { background: var(--app-canvas); color: var(--app-primary-dark); }
.app-navbar.is-admin .nav-link.active {
  background: var(--app-primary-dark);
  color: white;
  font-weight: 650;
  box-shadow: none;
}
.app-navbar.is-admin .nav-link.active :deep(.va-icon) { color: white; }
.app-navbar.is-admin .workspace-identity { margin-top: auto; border-color: var(--app-line); }
.app-navbar.is-admin :is(a, button):focus-visible { outline: 2px solid var(--app-info); outline-offset: 2px; }
.workspace-topbar.is-admin { padding-block: 8px; }
.workspace-topbar.is-admin .sidebar-toggle { border: 1px solid var(--app-line); box-shadow: none; }
.workspace-topbar.is-admin .user-avatar { color: var(--app-primary-dark); background: var(--app-primary-soft); }
.workspace-topbar.is-admin .breadcrumbs { min-width: 0; color: var(--app-muted); font-size: 13px; }
.workspace-topbar.is-admin .breadcrumbs strong { color: var(--app-ink); font-weight: 650; }
@media (max-width: 1023px) {
  .app-navbar.is-admin.menu-open { background: transparent; border: 0; }
  .app-navbar.is-admin .navbar-inner { position: relative; margin-inline: 0 auto; background: var(--app-surface); gap: 18px; }
  .app-navbar.is-admin .distributor-drawer-close { top: 12px; color: var(--app-ink); background: var(--app-canvas); border-color: var(--app-line); }
  .workspace-topbar.is-admin .sidebar-toggle:not(.distributor-mobile-toggle) { display: none; }
  .workspace-topbar.is-admin .topbar-leading { gap: 10px; }
}
@media (max-width: 600px) {
  .workspace-topbar.is-admin .breadcrumbs li:not(:last-child) { display: none; }
  .workspace-topbar.is-admin .breadcrumbs li::before { display: none; }
  .workspace-topbar.is-admin .account-menu > summary { padding-inline: 4px; }
}
</style>
