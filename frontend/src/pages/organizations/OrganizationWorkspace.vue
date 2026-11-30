<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { VaButton } from 'vuestic-ui'
import EmptyState from '../../components/EmptyState.vue'
import PageHeader from '../../components/PageHeader.vue'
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
    <PageHeader v-if="current && route.name === 'organizations'" :title="current.organizationName"
      :context="current.role === 'OWNER' ? 'Thông tin đơn vị nuôi trồng' : 'Nơi làm việc'"
      :description="roleLabels[current.role]">
      <template v-if="current.role === 'OWNER'" #actions>
        <VaButton icon="edit" :to="{ name: 'org-profile', params: { orgId: organizations.activeId } }">Chỉnh sửa hồ sơ</VaButton>
      </template>
    </PageHeader>
    <div v-if="permitted" class="workspace-body"><RouterView /></div>
    <EmptyState v-else title="Bạn không có quyền mở trang này">
      <RouterLink :to="{ name: 'organizations' }">Về thông tin đơn vị</RouterLink>
    </EmptyState>
  </main>
</template>

<style scoped>
.workspace-body { min-width: 0; }
</style>
