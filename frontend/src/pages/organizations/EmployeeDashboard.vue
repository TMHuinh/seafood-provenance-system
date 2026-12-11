<script setup lang="ts">
import { VaIcon } from 'vuestic-ui'
import DashboardRecords, { type DashboardRecord } from './DashboardRecords.vue'

defineProps<{
  ponds: DashboardRecord[]
  drafts: DashboardRecord[]
  batches: DashboardRecord[]
  tasks: DashboardRecord[]
  todayCount: number
}>()
</script>

<template>
  <div class="dashboard-layout dashboard-columns">
    <section class="dashboard-panel dashboard-ponds">
      <header class="dashboard-panel-head">
        <div class="dashboard-heading"><VaIcon name="water" aria-hidden="true" /><h2>Ao được giao</h2></div>
        <RouterLink :to="{ name: 'farm-ponds' }">Xem tất cả ({{ ponds.length }})</RouterLink>
      </header>
      <DashboardRecords :records="ponds.slice(0, 6)" icon="water" empty="Chưa có ao được giao." />
    </section>
    <section class="dashboard-panel">
      <header class="dashboard-panel-head">
        <div>
          <h2>Nhật ký của tôi</h2>
          <p class="dashboard-muted">{{ todayCount }} ghi nhận hôm nay · Tối đa 8 vụ gần nhất</p>
        </div>
      </header>
      <DashboardRecords :records="drafts.slice(0, 6)" empty="Chưa có bản nháp trong các vụ gần nhất." />
      <p v-if="drafts.length > 6" class="dashboard-muted">Đang hiển thị 6/{{ drafts.length }} bản nháp.</p>
    </section>
    <section class="dashboard-panel">
      <header class="dashboard-panel-head"><h2>Vụ nuôi gần đây</h2><RouterLink :to="{ name: 'farm-batches' }">Xem vụ nuôi</RouterLink></header>
      <DashboardRecords :records="batches" empty="Chưa có vụ nuôi tại các ao được giao." />
    </section>
    <section v-if="tasks.length" class="dashboard-panel">
      <header class="dashboard-panel-head"><div><h2>Cần xác nhận</h2><p class="dashboard-muted">Trong tối đa 8 vụ gần nhất</p></div></header>
      <DashboardRecords :records="tasks.slice(0, 6)" empty="Không có hồ sơ chờ xác nhận." />
      <p v-if="tasks.length > 6" class="dashboard-muted">Đang hiển thị 6/{{ tasks.length }} hồ sơ.</p>
    </section>
  </div>
</template>
