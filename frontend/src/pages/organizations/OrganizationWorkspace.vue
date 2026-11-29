<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { VaIcon } from 'vuestic-ui'
import EmptyState from '../../components/EmptyState.vue'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { roleLabels } from './model'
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
  <main class="page-container org-page">
    <header v-if="current && route.name === 'organizations'" class="workspace-header">
      <span class="workspace-icon"><VaIcon name="domain" aria-hidden="true" /></span>
      <div class="workspace-identity">
        <p class="org-muted">Đơn vị nuôi trồng</p>
        <h1>{{ current.organizationName }}</h1>
        <span class="workspace-badge workspace-badge-active">{{ roleLabels[current.role] }}</span>
      </div>
    </header>
    <div v-if="permitted" class="workspace-body"><RouterView /></div>
    <EmptyState v-else title="Bạn không có quyền mở trang này">
      <RouterLink :to="{ name: 'organizations' }">Về thông tin đơn vị</RouterLink>
    </EmptyState>
  </main>
</template>
