<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { Capacitor } from '@capacitor/core'
import { RouterView, useRoute, useRouter } from 'vue-router'

import { AUTH_UNAUTHORIZED_EVENT, PRODUCTION_SCOPE_DENIED_EVENT, TOKEN_KEY } from './api/client'
import { VaAlert, VaButton } from 'vuestic-ui'
import LoadingState from './components/LoadingState.vue'
import OrganizationDashboard from './pages/organizations/OrganizationDashboard.vue'
import { useOrganizationsStore } from './stores/organizations.store'
import AppNavbar from './components/AppNavbar.vue'
import AppToasts from './components/AppToasts.vue'
import FeedbackDialog from './components/FeedbackDialog.vue'
import { useAuthStore } from './stores/auth.store'
import { STAFF_ACTIVATION_ROUTE } from './pages/organizations/staff-activation'
import './assets/farming-workspace.css'
import './assets/farmer-v2.css'
import './assets/transporter-mobile.css'
import './assets/distributor-mobile.css'

const router = useRouter()
const route = useRoute()
const publicTrace = computed(() => route.name === 'trace')
const activating = computed(() => route.name === STAFF_ACTIVATION_ROUTE)
const personalProfile = computed(() => route.name === 'personal-profile')
const authStore = useAuthStore()
const organizations = useOrganizationsStore()
const isFarmer = computed(() => authStore.user?.role === 'FARMER')
const scopeRevision = ref(0)
const routeSession = computed(() => {
  if (activating.value) return STAFF_ACTIVATION_ROUTE
  const token = authStore.token ?? 'guest'
  return `${token}:${organizations.activeId}:${scopeRevision.value}`
})
const profileError = ref('')
const waiting = computed(() => !publicTrace.value && !activating.value && authStore.isAuthenticated
  && ((!authStore.user && !profileError.value)
    || (!personalProfile.value && isFarmer.value && !organizations.data && !organizations.error)))
async function loadProfile() {
  profileError.value = ''
  const token = authStore.token
  await authStore.fetchMe()
  if (token && token === authStore.token && !authStore.user) profileError.value = 'Không thể tải hồ sơ tài khoản.'
}
watch([() => authStore.token, publicTrace], ([token, publicPage]) => {
  if (token && !publicPage && !authStore.user) void loadProfile()
}, { immediate: true, flush: 'post' })
watch([isFarmer, publicTrace, () => authStore.token], ([farmer, publicPage]) => {
  if (farmer && !publicPage && !organizations.data && !organizations.loading) void organizations.load()
}, { immediate: true })
watch([() => route.params.orgId, () => route.params.farmId, () => organizations.memberships], ([orgId, farmId]) => {
  if (typeof orgId === 'string') organizations.select(orgId)
  else if (typeof farmId === 'string') {
    const related = organizations.memberships.find(member => member.farms.some(item => item.id === farmId))
    if (related) organizations.select(related.organizationId)
  }
}, { immediate: true })
watch(() => organizations.activeId, () => authStore.resetDomainState())
function retryScope() {
  if (!authStore.user) void loadProfile()
  else void organizations.load()
}
function sidebarPreference(key: string) {
  const collapsed = ref(false)
  try { collapsed.value = localStorage.getItem(key) === 'true' } catch { /* Storage may be unavailable. */ }
  watch(collapsed, (value) => {
    try { localStorage.setItem(key, String(value)) } catch { /* Keep the toggle usable without storage. */ }
  })
  return collapsed
}
const sidebarCollapsed = sidebarPreference('seafood_sidebar_collapsed')
const farmingSidebarCollapsed = sidebarPreference('seafood_farming_sidebar_collapsed')
const distributorSidebarCollapsed = sidebarPreference('seafood_distributor_sidebar_collapsed')
const adminSidebarCollapsed = sidebarPreference('seafood_admin_sidebar_collapsed')
const transportWorkspace = computed(() => authStore.user?.role === 'TRANSPORTER' && ['home', 'transports'].includes(String(route.name)))
const workspace = computed(() => authStore.isAuthenticated && !publicTrace.value && !activating.value && !['login', 'register'].includes(String(route.name)))
const distributorWorkspace = computed(() => workspace.value && authStore.user?.role === 'DISTRIBUTOR')
const adminWorkspace = computed(() => workspace.value && authStore.user?.role === 'ADMIN')
const nativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
const farmingWorkspace = computed(() => workspace.value && isFarmer.value)
const mobileWidth = window.matchMedia('(width < 1024px)')
const narrowScreen = ref(mobileWidth.matches)
const viewportHeight = ref<string>()
const viewportOffset = ref<string>()
const keyboardOpen = ref(false)
let fullViewportHeight = 0
let viewportWidth = 0
const transporterMobile = computed(() => workspace.value && authStore.user?.role === 'TRANSPORTER'
  && (nativeAndroid || narrowScreen.value))
provide('transporterMobile', transporterMobile)
const distributorMobile = computed(() => distributorWorkspace.value && (nativeAndroid || narrowScreen.value))
const mobileWorkspace = computed(() => transporterMobile.value || distributorMobile.value)
provide('distributorMobile', distributorMobile)
function updateMobileViewport() {
  narrowScreen.value = mobileWidth.matches
  const viewport = window.visualViewport
  viewportHeight.value = viewport?.scale === 1 ? `${viewport.height}px` : undefined
  viewportOffset.value = viewport?.scale === 1 ? `${viewport.offsetTop}px` : undefined
  const focused = document.activeElement?.matches('input:not([type="checkbox"], [type="radio"], [type="file"]), textarea')
  if (viewportWidth !== window.innerWidth || !focused) {
    viewportWidth = window.innerWidth
    fullViewportHeight = window.innerHeight
  }
  // Android can resize the layout viewport as well as the visual viewport.
  keyboardOpen.value = Boolean(focused && viewport?.scale === 1 && fullViewportHeight - viewport.height > 120)
}
watch([farmingWorkspace, mobileWorkspace], ([farmer, transporter]) => {
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = farmer || transporter ? 'manual' : 'auto'
}, { immediate: true })
watch(mobileWorkspace, (enabled, _, onCleanup) => {
  if (!enabled) return
  fullViewportHeight = window.innerHeight
  updateMobileViewport()
  window.addEventListener('resize', updateMobileViewport)
  window.visualViewport?.addEventListener('resize', updateMobileViewport)
  window.visualViewport?.addEventListener('scroll', updateMobileViewport)
  onCleanup(() => {
    window.removeEventListener('resize', updateMobileViewport)
    window.visualViewport?.removeEventListener('resize', updateMobileViewport)
    window.visualViewport?.removeEventListener('scroll', updateMobileViewport)
  })
}, { immediate: true })
const activeSidebar = computed(() => distributorWorkspace.value ? distributorSidebarCollapsed
  : farmingWorkspace.value ? farmingSidebarCollapsed : adminWorkspace.value ? adminSidebarCollapsed : sidebarCollapsed)
const collapsed = computed(() => activeSidebar.value.value)
function toggleSidebar() {
  const preference = activeSidebar.value
  preference.value = !preference.value
}

function handleAndroidBack(event: Event) {
  if (!farmingWorkspace.value && !mobileWorkspace.value) return
  const dialog = document.querySelector('dialog.feedback-dialog:modal') ?? [...document.querySelectorAll('dialog:modal')].at(-1)
  if (dialog) {
    event.preventDefault()
    const canceled = dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    if (distributorMobile.value && canceled && dialog instanceof HTMLDialogElement) dialog.close()
    return
  }
  if (document.body.classList.contains('va-modal-open')) {
    event.preventDefault()
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', code: 'Escape' }))
    return
  }
  const menu = document.querySelector<HTMLDetailsElement>('.farming-workspace :is(.account-menu, .farmer-record-menu)[open], :is(.transporter-mobile, .distributor-mobile) :is(.account-menu, .pdf-menu)[open]')
  if (menu) {
    event.preventDefault()
    menu.open = false
    menu.querySelector('summary')?.focus()
    return
  }
  if (window.history.state?.back) {
    event.preventDefault()
    router.back()
  }
}

function handleUnauthorized() {
  const redirect = route.fullPath
  authStore.clearSession()
  if (publicTrace.value) return
  router.push({ name: 'login', query: { redirect } })
}

function handleStorage(event: StorageEvent) {
  if (event.storageArea !== localStorage || (event.key !== TOKEN_KEY && event.key !== null)) return
  authStore.syncSession()
  if (publicTrace.value || activating.value) return
  void router.replace({ name: authStore.isAuthenticated ? 'home' : 'login' })
}

async function refreshDeniedScope() {
  if (!isFarmer.value || organizations.loading) return
  const currentId = organizations.activeId
  const before = JSON.stringify(organizations.memberships)
  await organizations.load()
  if (currentId !== organizations.activeId || before === JSON.stringify(organizations.memberships)) return
  authStore.resetDomainState()
  scopeRevision.value++
}

onMounted(() => {
  mobileWidth.addEventListener('change', updateMobileViewport)
  window.addEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized)
  window.addEventListener(PRODUCTION_SCOPE_DENIED_EVENT, refreshDeniedScope)
  window.addEventListener('storage', handleStorage)
  if (nativeAndroid) window.addEventListener('farmer-android-back', handleAndroidBack)
})

onBeforeUnmount(() => {
  mobileWidth.removeEventListener('change', updateMobileViewport)
  window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized)
  window.removeEventListener(PRODUCTION_SCOPE_DENIED_EVENT, refreshDeniedScope)
  window.removeEventListener('storage', handleStorage)
  if (nativeAndroid) window.removeEventListener('farmer-android-back', handleAndroidBack)
})
</script>

<template>
  <div class="app-shell" :class="{
    'is-workspace': workspace,
    'transport-workspace': transportWorkspace,
    'transporter-mobile': transporterMobile,
    'transporter-keyboard-open': transporterMobile && keyboardOpen,
    'farming-workspace': farmingWorkspace,
    'farmer-native': farmingWorkspace && nativeAndroid,
    'distributor-workspace': distributorWorkspace,
    'distributor-mobile': distributorMobile,
    'distributor-keyboard-open': distributorMobile && keyboardOpen,
    'admin-workspace': adminWorkspace,
  }" :style="{
    '--sidebar-width': collapsed ? 'var(--app-sidebar-collapsed-width)' : 'var(--app-sidebar-width)',
    '--transporter-viewport-height': mobileWorkspace ? viewportHeight : undefined,
    '--transporter-viewport-offset': mobileWorkspace ? viewportOffset : undefined,
  }">
    <a class="skip-link" href="#main-content">Đến nội dung chính</a>
    <AppNavbar v-if="!publicTrace && !activating" :collapsed="collapsed" :transporter-mobile="transporterMobile" :distributor-mobile="distributorMobile" @toggle-sidebar="toggleSidebar" />
    <div id="main-content" class="workspace-content" tabindex="-1">
      <LoadingState v-if="waiting" />
      <div v-else-if="!publicTrace && !activating && ((authStore.isAuthenticated && !authStore.user && profileError) || (!personalProfile && isFarmer && organizations.error && !organizations.data))" class="page-container">
        <VaAlert color="danger" role="alert">{{ !authStore.user ? profileError : organizations.error }}</VaAlert>
        <VaButton preset="secondary" @click="retryScope">Thử lại</VaButton>
      </div>
      <OrganizationDashboard v-else-if="isFarmer && route.name === 'home'" :key="routeSession" />
      <RouterView v-else :key="routeSession" />
    </div>
    <AppToasts :transporter="transportWorkspace" :distributor="distributorWorkspace" />
    <FeedbackDialog :transporter="transportWorkspace" :distributor="distributorWorkspace" />
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
}
.distributor-workspace {
  --app-ink: #102a36;
  --app-muted: #506578;
  --app-primary: #0d9488;
  --app-primary-dark: #0f766e;
  --dist-primary-hover: #115e59;
  --app-primary-soft: #e1f6f1;
  --app-success: #08783f;
  --app-warning: #965506;
  --app-danger: #b42323;
  --app-info: #075985;
  --app-success-soft: #e0f7e9;
  --app-warning-soft: #fff4df;
  --app-danger-soft: #fff0ed;
  --app-info-soft: #e6f4ff;
  --app-canvas: #f3f8f9;
  --app-surface: #fff;
  --app-surface-muted: #f6fafb;
  --app-line: #dbe8ed;
  --app-sidebar: #06343d;
  --dist-sidebar-end: #07545c;
  --dist-sidebar-active: #087b72;
  --app-sidebar-text: #d4eaed;
  --app-divider: #31626a;
  --app-control-line: #bacbd2;
  --app-radius: 15px;
  --app-control-radius: 10px;
  --app-header-height: 64px;
  --app-sidebar-width: 248px;
  --app-sidebar-collapsed-width: 72px;
  --app-shadow: 0 4px 12px rgb(18 68 78 / 7%);
  --dist-motion: 180ms ease;
  --va-primary: var(--app-primary-dark);
  --va-success: var(--app-success);
  --va-warning: var(--app-warning);
  --va-danger: var(--app-danger);
  --va-info: var(--app-info);
}
.transport-workspace > .workspace-content {
  background: linear-gradient(#f5f9fb, #edf4f9);
}
.distributor-workspace > .workspace-content {
  min-width: 0;
  background: var(--app-canvas);
}
.admin-workspace > .workspace-content { background: var(--app-canvas); }
</style>
