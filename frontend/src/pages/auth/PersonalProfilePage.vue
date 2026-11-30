<script setup lang="ts">
import PageHeader from '../../components/PageHeader.vue'
import { useAuthStore } from '../../stores/auth.store'
import { useOrganizationsStore } from '../../stores/organizations.store'
import { roleLabels } from '../organizations/model'
import { ROLE_LABELS } from '../../types'
import '../organizations/organizations.css'

const auth = useAuthStore()
const organizations = useOrganizationsStore()
</script>

<template>
  <main v-if="auth.user" class="page-container org-page" :class="{ 'farming-profile': auth.user.role === 'FARMER' }">
    <PageHeader title="Hồ sơ cá nhân" />
    <section class="org-panel org-stack" aria-label="Thông tin tài khoản">
      <h2 v-if="auth.user.role === 'FARMER'">Thông tin tài khoản</h2>
      <dl>
        <dt>Họ và tên</dt><dd>{{ auth.user.full_name }}</dd>
        <dt>Email</dt><dd>{{ auth.user.email || '—' }}</dd>
        <dt>Số điện thoại</dt><dd>{{ auth.user.phone || '—' }}</dd>
        <dt>Vai trò hệ thống</dt><dd>{{ ROLE_LABELS[auth.user.role] }}</dd>
      </dl>
    </section>
    <section v-if="auth.user.role === 'FARMER' && organizations.current" class="org-panel org-stack" aria-label="Nơi làm việc hiện tại">
      <h2>Nơi làm việc hiện tại</h2>
      <dl>
        <dt>Đơn vị</dt><dd>{{ organizations.current.organizationName }}</dd>
        <dt>Vai trò tại đơn vị</dt><dd>{{ roleLabels[organizations.current.role] }}</dd>
        <template v-if="organizations.current.farmId">
          <dt>Cơ sở</dt><dd>{{ organizations.current.farms.find(farm => farm.id === organizations.current?.farmId)?.name || '—' }}</dd>
        </template>
      </dl>
      <RouterLink :to="{ name: 'organizations' }">Xem thông tin đơn vị</RouterLink>
    </section>
  </main>
</template>

<style scoped>
.farming-profile {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--app-space-4);
  align-items: start;
}
.farming-profile > :first-child { grid-column: 1 / -1; margin-bottom: 0; }
.farming-profile > section { min-width: 0; margin: 0; }
.farming-profile > section:only-of-type { grid-column: 1 / -1; }
.farming-profile a { display: inline-flex; align-items: center; min-height: var(--app-control-height); }
@media (max-width: 900px) {
  .farming-profile { grid-template-columns: 1fr; }
}
</style>
