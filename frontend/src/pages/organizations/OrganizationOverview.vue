<script setup lang="ts">
import { VaButton } from 'vuestic-ui'
import EmptyState from '../../components/EmptyState.vue'
import { useOrganizationsStore } from '../../stores/organizations.store'

const organizations = useOrganizationsStore()
</script>

<template>
  <div class="org-page">
    <section v-if="organizations.current?.role === 'OWNER'" class="org-panel org-stack">
      <h2>Hồ sơ đơn vị</h2>
      <dl>
        <dt>Người đại diện</dt><dd>{{ organizations.current.organizationProfile?.representative || '—' }}</dd>
        <dt>Địa chỉ</dt><dd>{{ organizations.current.organizationProfile?.address || '—' }}</dd>
        <dt>Số điện thoại</dt><dd>{{ organizations.current.organizationProfile?.phone || '—' }}</dd>
        <dt>Email</dt><dd>{{ organizations.current.organizationProfile?.email || '—' }}</dd>
        <dt>Mã số thuế</dt><dd>{{ organizations.current.organizationProfile?.taxCode || '—' }}</dd>
      </dl>
      <div class="org-actions">
        <VaButton :to="{ name: 'org-staff', params: { orgId: organizations.activeId } }" preset="secondary" icon="groups">Quản lý nhân viên</VaButton>
        <VaButton preset="secondary" :to="{ name: 'personal-profile' }">Hồ sơ cá nhân</VaButton>
      </div>
    </section>
    <section v-else-if="organizations.current" class="org-panel org-stack">
      <h2>Cơ sở làm việc</h2>
      <p>{{ organizations.current.farms.find(farm => farm.id === organizations.current?.farmId)?.name || 'Chưa có cơ sở làm việc' }}</p>
      <h3>Ao được giao</h3>
      <p v-if="!organizations.current.ponds.length" class="org-muted">Chủ đơn vị chưa giao ao cho bạn.</p>
      <ul v-else class="org-list org-records">
        <li v-for="pond in organizations.current.ponds" :key="pond.pondId" class="org-row">
          <div><strong>{{ pond.name }}</strong><p class="org-muted">{{ pond.code }}</p></div>
          <RouterLink :to="{ name: 'pond-detail', params: { farmId: pond.farmId, pondId: pond.pondId } }">Mở ao</RouterLink>
        </li>
      </ul>
      <div class="org-actions"><VaButton preset="secondary" :to="{ name: 'personal-profile' }">Hồ sơ cá nhân</VaButton></div>
    </section>
    <EmptyState v-else title="Chưa có đơn vị nuôi trồng"
      description="Nếu có nơi làm việc mới, hãy mở liên kết xác nhận được gửi đến email của bạn.">
      <VaButton preset="secondary" :to="{ name: 'personal-profile' }">Xem hồ sơ cá nhân</VaButton>
    </EmptyState>
  </div>
</template>
