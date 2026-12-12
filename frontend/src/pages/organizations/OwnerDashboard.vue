<script setup lang="ts">
import { computed } from 'vue'
import FarmerMetrics from '../../components/farming/FarmerMetrics.vue'
import { VaIcon, VaPopover } from 'vuestic-ui'
import { date, quantity } from '../lots/lot-utils'
import { summarizeYield } from './overview-yield'
import type { DashboardRecord } from './DashboardRecords.vue'

const props = defineProps<{
  activity: (DashboardRecord & { icon: string; timestamp: string })[]
  hasBatches: boolean
  yieldRows: { month: string; quantity: number }[]
  farmYield: { farmId: string; farmName: string; quantity: number }[]
  farmCount: number
  pondCount: number
  activeBatches: number
  readyBatches: number
  staffCount: number
  pendingActivations: number
  unassigned: number
  organizationId: string
  farmId: string
}>()
const metrics = computed(() => [
  { label: 'Cơ sở nuôi', value: props.farmCount, icon: 'domain', tone: 'primary' },
  { label: 'Ao nuôi', value: props.pondCount, icon: 'waves', tone: 'blue' },
  { label: 'Vụ đang hoạt động', value: props.activeBatches, icon: 'calendar_month', tone: 'green' },
  { label: 'Sẵn sàng thu hoạch', value: props.readyBatches, icon: 'task_alt', tone: 'amber' },
])
const farmQuery = computed(() => ({ farmId: props.farmId || undefined }))
const staffRoute = computed(() => ({ name: 'org-staff', params: { orgId: props.organizationId }, query: { farm: props.farmId || undefined } }))
const checklist = computed(() => [
  { icon: 'waves', count: props.unassigned, label: 'ao chưa phân công', to: { name: 'farm-ponds', query: farmQuery.value } },
  { icon: 'groups', count: props.staffCount, label: 'nhân viên đang làm việc', to: staffRoute.value },
  { icon: 'layers', count: props.readyBatches, label: 'vụ sẵn sàng thu hoạch', to: { name: 'farm-batches', query: farmQuery.value } },
  { icon: 'assignment_turned_in', count: props.pendingActivations, label: 'yêu cầu xác nhận nơi làm việc', to: staffRoute.value },
])
const yieldSummary = computed(() => summarizeYield(props.yieldRows))
const percent = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' })
const monthLabel = (month: string) => month.slice(5) + '/' + month.slice(0, 4)
const chartStep = computed(() => {
  const quarter = Math.max(4, ...props.yieldRows.map(row => row.quantity)) / 4
  const unit = 10 ** Math.floor(Math.log10(quarter))
  return Math.ceil(quarter / unit) * unit
})
const chartTicks = computed(() => [4, 3, 2, 1, 0].map(tick => tick * chartStep.value))
</script>

<template>
  <div class="dashboard-layout dashboard-columns owner-dashboard">
    <FarmerMetrics :metrics="metrics" aria-label="Tóm tắt sản xuất" />

    <div class="farmer-dashboard-tools">
      <nav class="dashboard-quick-actions" aria-label="Thao tác nhanh">
        <RouterLink :to="{ name: 'farm-batches', query: farmQuery }"><VaIcon name="play_circle" aria-hidden="true" />Vụ nuôi</RouterLink>
        <RouterLink :to="{ name: 'farm-logs', query: farmQuery }"><VaIcon name="edit_note" aria-hidden="true" />Nhật ký</RouterLink>
        <RouterLink :to="{ name: 'farm-harvest', query: farmQuery }"><VaIcon name="agriculture" aria-hidden="true" />Thu hoạch</RouterLink>
      </nav>
      <slot name="scope" />
    </div>

    <section class="dashboard-panel dashboard-checks">
      <header class="dashboard-panel-head">
        <div class="dashboard-heading"><VaIcon name="domain" aria-hidden="true" /><h2>Tình hình đơn vị</h2></div>
      </header>
      <ul class="dashboard-checklist">
        <li v-if="farmCount === 0"><RouterLink :to="{ name: 'farms' }">Tạo cơ sở nuôi</RouterLink></li>
        <li v-else-if="pondCount === 0"><RouterLink :to="{ name: 'farm-ponds', query: farmQuery }">Thêm ao nuôi</RouterLink></li>
        <li v-else-if="!hasBatches"><RouterLink :to="{ name: 'farm-batches', query: farmQuery }">Tạo vụ nuôi</RouterLink></li>
        <li v-for="item in checklist" :key="item.label">
          <RouterLink :to="item.to">
            <VaIcon class="overview-row-icon" :name="item.icon" aria-hidden="true" />
            <span><strong>{{ quantity(item.count) }}</strong> {{ item.label }}</span>
            <VaIcon class="overview-chevron" name="chevron_right" aria-hidden="true" />
          </RouterLink>
        </li>
      </ul>
    </section>

    <section class="dashboard-panel dashboard-chart">
      <header class="dashboard-panel-head">
        <div class="dashboard-heading"><VaIcon name="bar_chart" aria-hidden="true" /><h2>Sản lượng theo tháng</h2></div>
        <RouterLink :to="{ name: 'production', query: farmQuery }">Xem báo cáo<VaIcon name="chevron_right" aria-hidden="true" /></RouterLink>
      </header>
      <p v-if="!yieldRows.length" class="dashboard-muted">Chưa có số liệu thu hoạch trong phạm vi này.</p>
      <template v-else>
        <dl class="overview-yield-summary" aria-label="Tóm tắt các tháng có số liệu trên biểu đồ">
          <div>
            <VaIcon name="layers" class="overview-row-icon" aria-hidden="true" />
            <dt>Tổng sản lượng</dt><dd>{{ quantity(yieldSummary.total) }} kg</dd>
          </div>
          <div>
            <VaIcon name="bar_chart" class="overview-row-icon" aria-hidden="true" />
            <dt>Trung bình/tháng</dt><dd>{{ quantity(yieldSummary.average) }} kg</dd>
          </div>
          <div class="overview-yield-comparison">
            <VaIcon name="trending_up" class="overview-row-icon" aria-hidden="true" />
            <dt>So với tháng trước</dt><dd>{{ yieldSummary.change === null ? '—' : percent.format(yieldSummary.change) }}</dd>
          </div>
        </dl>
        <figure class="farmer-yield">
          <figcaption>Sản lượng (kg)</figcaption>
          <div class="farmer-yield-plot">
            <div class="farmer-yield-axis" aria-hidden="true">
              <span v-for="tick in chartTicks" :key="tick">{{ quantity(tick) }}</span>
            </div>
            <ul class="farmer-yield-bars">
              <li v-for="row in yieldRows" :key="row.month" :style="{ '--bar-height': row.quantity / (chartStep * 4) * 100 + '%' }">
                <div class="farmer-yield-track" tabindex="0" :aria-label="`Tháng ${monthLabel(row.month)}: ${quantity(row.quantity)} kg`">
                  <span class="farmer-yield-bar" aria-hidden="true"><strong>{{ quantity(row.quantity) }} kg</strong></span>
                </div>
                <small aria-hidden="true">{{ monthLabel(row.month) }}</small>
              </li>
            </ul>
          </div>
        </figure>
      </template>
      <template v-if="farmYield.length > 1">
        <h3 class="dashboard-subheading">Theo cơ sở</h3>
        <dl class="dashboard-farm-yield">
          <div v-for="farm in farmYield" :key="farm.farmId">
            <dt>{{ farm.farmName }}</dt><dd>{{ quantity(farm.quantity) }} kg</dd>
          </div>
        </dl>
      </template>
    </section>

    <section class="dashboard-panel overview-activity">
      <header class="dashboard-panel-head">
        <div class="dashboard-heading"><VaIcon name="bolt" aria-hidden="true" /><h2>Hoạt động gần đây</h2></div>
      </header>
      <ul v-if="activity.length" class="overview-timeline" role="list">
        <li v-for="item in activity" :key="item.id" class="overview-timeline-row">
          <span class="overview-timeline-icon"><VaIcon :name="item.icon" aria-hidden="true" /></span>
          <RouterLink class="overview-timeline-link" :to="item.destination">{{ item.title }}</RouterLink>
          <time :datetime="item.timestamp">{{ date(item.timestamp, true) }}</time>
          <div class="overview-timeline-meta">
            <VaPopover :message="item.detail" :trigger="['hover', 'click']" placement="top-start"
              content-class="overview-timeline-tooltip">
              <button type="button" class="overview-timeline-detail" :aria-label="`Xem đầy đủ: ${item.detail}`">{{ item.detail }}</button>
            </VaPopover>
          </div>
        </li>
      </ul>
      <p v-else class="dashboard-muted">Chưa có nhật ký đã xác nhận hoặc lô thu hoạch trong các vụ gần nhất.</p>
    </section>
  </div>
</template>
