<script setup lang="ts">
import { computed } from 'vue'
import { VaIcon } from 'vuestic-ui'
import { quantity } from '../lots/lot-utils'
import DashboardRecords, { type DashboardRecord } from './DashboardRecords.vue'

const props = defineProps<{
  tasks: DashboardRecord[]
  batches: DashboardRecord[]
  ponds: DashboardRecord[]
  yieldRows: { month: string; quantity: number }[]
  farmYield: { farmId: string; farmName: string; quantity: number }[]
  farmCount: number
  pondCount: number
  activeBatches: number
  staffCount: number
  pendingActivations: number
  unassigned: number
  organizationId: string
  farmId: string
}>()
const metrics = computed(() => [
  { label: 'Cơ sở nuôi', value: props.farmCount, icon: 'domain', tone: 'primary' },
  { label: 'Ao nuôi', value: props.pondCount, icon: 'water', tone: 'info' },
  { label: 'Vụ đang nuôi', value: props.activeBatches, icon: 'calendar_month', tone: 'success' },
  { label: 'Nhân viên đang làm việc', value: props.staffCount, icon: 'groups', tone: 'primary' },
])
const maxYield = computed(() => Math.max(1, ...props.yieldRows.map(row => row.quantity)))
</script>

<template>
  <div class="dashboard-layout dashboard-columns">
    <dl class="dashboard-metrics">
      <div v-for="metric in metrics" :key="metric.label" :data-tone="metric.tone">
        <VaIcon :name="metric.icon" aria-hidden="true" size="20px" />
        <dt>{{ metric.label }}</dt><dd>{{ metric.value.toLocaleString('vi-VN') }}</dd>
      </div>
    </dl>

    <section class="dashboard-panel dashboard-priority">
      <header class="dashboard-panel-head">
        <div class="dashboard-heading"><VaIcon name="assignment" aria-hidden="true" /><div><h2>Cần xác nhận</h2><p class="dashboard-muted">Trong tối đa 8 vụ gần nhất</p></div></div>
        <span v-if="tasks.length" class="dashboard-count">{{ tasks.length }}</span>
      </header>
      <DashboardRecords :records="tasks.slice(0, 8)" empty="Không có hồ sơ chờ xác nhận trong các vụ gần nhất." />
      <p v-if="tasks.length > 8" class="dashboard-muted">Đang hiển thị 8/{{ tasks.length }} hồ sơ.</p>
    </section>

    <section class="dashboard-panel">
      <header class="dashboard-panel-head"><h2>Tình hình đơn vị</h2></header>
      <ul class="dashboard-checklist">
        <li v-if="farmCount === 0"><RouterLink :to="{ name: 'farms' }">Tạo cơ sở nuôi</RouterLink></li>
        <li v-else-if="pondCount === 0"><RouterLink :to="{ name: 'farm-ponds', query: { farmId: farmId || undefined } }">Thêm ao nuôi</RouterLink></li>
        <li v-else-if="batches.length === 0"><RouterLink :to="{ name: 'farm-batches', query: { farmId: farmId || undefined } }">Mở danh sách để tạo vụ nuôi</RouterLink></li>
        <li v-if="pondCount"><RouterLink :to="{ name: 'farm-ponds', query: { farmId: farmId || undefined } }">{{ unassigned }} ao chưa phân công</RouterLink></li>
        <li><RouterLink :to="{ name: 'org-staff', params: { orgId: organizationId }, query: { farm: farmId || undefined } }">{{ pendingActivations }} yêu cầu xác nhận nơi làm việc</RouterLink></li>
      </ul>
      <DashboardRecords v-if="ponds.length" :records="ponds.slice(0, 5)" empty="Chưa có ao nuôi." />
    </section>

    <section class="dashboard-panel">
      <header class="dashboard-panel-head">
        <h2>Vụ gần đây</h2>
        <RouterLink :to="{ name: 'farm-batches', query: { farmId: farmId || undefined } }">Xem vụ nuôi</RouterLink>
      </header>
      <DashboardRecords :records="batches" empty="Chưa có vụ nuôi trong phạm vi này." />
    </section>

    <section class="dashboard-panel">
      <header class="dashboard-panel-head">
        <h2>Sản lượng theo tháng</h2>
        <RouterLink :to="{ name: 'production', query: { farmId: farmId || undefined } }">Xem báo cáo</RouterLink>
      </header>
      <p v-if="!yieldRows.length" class="dashboard-muted">Chưa có số liệu thu hoạch trong phạm vi này.</p>
      <ul v-else class="dashboard-yield">
        <li v-for="row in yieldRows" :key="row.month">
          <span>{{ row.month.slice(5) }}/{{ row.month.slice(0, 4) }}</span>
          <span class="dashboard-yield-track" aria-hidden="true"><span :style="{ inlineSize: `${row.quantity / maxYield * 100}%` }" /></span>
          <strong>{{ quantity(row.quantity) }} kg</strong>
        </li>
      </ul>
      <template v-if="farmYield.length > 1">
        <h3 class="dashboard-subheading">Theo cơ sở</h3>
        <dl class="dashboard-farm-yield">
          <div v-for="farm in farmYield" :key="farm.farmId">
            <dt>{{ farm.farmName }}</dt><dd>{{ quantity(farm.quantity) }} kg</dd>
          </div>
        </dl>
      </template>
    </section>
  </div>
</template>
