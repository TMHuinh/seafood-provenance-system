<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import EmptyState from '../../components/EmptyState.vue'
import { useOrganizationsStore } from '../../stores/organizations.store'
import './organizations.css'
import './workspace.css'

const route = useRoute()
const organizations = useOrganizationsStore()
const current = computed(() => organizations.current)
const permitted = computed(() => {
  if (!route.params.orgId) return true
  if (route.params.orgId !== current.value?.organizationId) return false
  return organizations.abilities.staff
})
</script>

<template>
  <main class="page-container org-page farmer-v2-page farmer-production-page">
    <div v-if="permitted" class="workspace-body"><RouterView /></div>
    <EmptyState v-else title="Bạn không có quyền mở trang này">
      <RouterLink :to="{ name: 'organizations' }">Về thông tin đơn vị</RouterLink>
    </EmptyState>
  </main>
</template>

<style scoped>
.workspace-body { min-width: 0; }
.workspace-body > :deep(.org-page) { display: grid; gap: 14px; }
.workspace-body > :deep(.org-page > :not(dialog)) { min-width: 0; margin-block: 0; }
.workspace-body :deep(.org-page .va-button) { min-height: 44px; }
@media (max-width: 700px) {
  .workspace-body > :deep(.org-page) { gap: 12px; }
  .workspace-body :deep(.org-page .va-button) { min-height: 48px; }
  .workspace-body :deep(.farmer-hero) { grid-template-columns: minmax(0, 1fr); }
  .workspace-body :deep(.farmer-hero-actions) { grid-area: 4 / 1; justify-content: flex-start; }
}
</style>
