<script setup lang="ts">
import { vietnamDay as localDay } from '../../utils/vietnam-date'
import { computed, inject, ref } from 'vue'
import { VaButton } from 'vuestic-ui'
import PageHeader from '../../components/PageHeader.vue'
import LoadingState from '../../components/LoadingState.vue'
import EmptyState from '../../components/EmptyState.vue'
import DistributorFilters from './DistributorFilters.vue'
import CopyCode from './CopyCode.vue'
import SectionHeading from './SectionHeading.vue'
import StatGrid from './StatGrid.vue'
import { SPECIES_LABELS } from '../../types'
import { date, kg, labels, liveQrStatus, qrTimeLeft, shortCode, useClock, useCollection, useDistributorData, type Collection, type DistributorQr } from './workspace'

const collection = useCollection<DistributorQr>('qr')
const mobile = inject('distributorMobile', ref(false))
const { result, loading, error, query, load } = collection
const mobileRows = computed(() => result.value?.items.map(qr => ({ ...qr, display_status: liveQrStatus(qr, now.value) })) ?? [])
const states = ['ACTIVE', 'EXPIRING', 'EXPIRED', 'CLOSED', 'REVOKED']
const icons: Record<string, string> = { ACTIVE: 'visibility', EXPIRING: 'schedule', EXPIRED: 'timer_off', CLOSED: 'lock', REVOKED: 'block' }
const colors = ['var(--app-primary-dark)', '#e1a02c', '#cf5555', '#397b9b', '#748499']
const now = useClock()
const alerts = useDistributorData<{ expiring: Pick<DistributorQr, 'trace_code' | 'lot_code' | 'public_expires_at'>[] }>(() => 'overview?days=7')
const startDay = computed(() => localDay(now.value - 29 * 86_400_000))
const endDay = computed(() => localDay(now.value))
const issuance = useDistributorData<Collection<DistributorQr>>(() => `qr?from=${startDay.value}&to=${endDay.value}`)
const issuanceSeries = computed(() => {
  const response = issuance.data.value
  if (!response?.total || response.items.length !== response.total) return []
  return Array.from({ length: 5 }, (_, index) => {
    const from = localDay(now.value - (29 - index * 6) * 86_400_000)
    const to = localDay(now.value - (24 - index * 6) * 86_400_000)
    const count = response.items.filter(qr => {
      const day = localDay(qr.created_at)
      return day >= from && day <= to
    }).length
    return { from, to, count }
  })
})
const maxIssued = computed(() => Math.max(1, ...issuanceSeries.value.map(item => item.count)))
const summary = computed(() => {
  const counts = result.value?.counts || {}
  return [
    { key: '', title: 'Tổng số mã QR', count: Object.values(counts).reduce((a, b) => a + b, 0), icon: 'qr_code_2' },
    ...states.map(key => ({
      key, title: labels[key] ?? key, icon: icons[key] ?? 'qr_code_2',
      count: (counts[key] || 0) + (key === 'ACTIVE' ? counts.EXPIRING || 0 : 0),
    })),
  ].map(card => ({ ...card, state: card.key, to: { query: { ...query.value, status: card.key || undefined, page: undefined } } }))
})
const distributionTotal = computed(() => summary.value[0]?.count || 0)
const distribution = computed(() => states.map((state, index) => ({
  state, label: labels[state], count: result.value?.counts[state] || 0, color: colors[index],
})))
const publicShare = computed(() => distributionTotal.value ? Math.round((summary.value[1]?.count || 0) * 100 / distributionTotal.value) : 0)
const ring = computed(() => {
  if (!distributionTotal.value) return 'var(--app-line)'
  let start = 0
  return `conic-gradient(${distribution.value.filter(item => item.count).map(item => {
    const end = start + item.count * 100 / distributionTotal.value
    const stop = `${item.color} ${start}% ${end}%`
    start = end
    return stop
  }).join(', ')})`
})
function refresh() { void load(); void alerts.load(); void issuance.load() }
</script>

<template>
  <main class="dist dist-collection qr-collection" :aria-busy="loading || alerts.loading.value || issuance.loading.value">
    <PageHeader title="Danh sách mã QR" description="Quản lý công khai hồ sơ truy xuất và nhãn theo từng chuyến đã đóng gói.">
      <template #actions>
        <va-button v-if="!mobile" preset="secondary" icon="refresh" :loading="loading" @click="refresh">Làm mới</va-button>
        <RouterLink class="dist-primary" :to="{ name: 'distributor-labels' }"><span class="material-icons" aria-hidden="true">print</span> In nhãn sản phẩm</RouterLink>
      </template>
    </PageHeader>
    <div class="dist-stack">
      <StatGrid v-if="result" :items="summary" />
      <div class="dist-split">
      <DistributorFilters :collection="collection" :states="states" item-label="mã QR" date-label="Ngày phát hành">
        <va-button v-if="error" preset="secondary" @click="load">Tải lại danh sách QR</va-button>
        <LoadingState v-else-if="loading" />
        <EmptyState v-else-if="!result?.items.length" title="Không có mã QR phù hợp" description="Có thể phát hành từ hồ sơ đã đóng gói và kiểm định." />
        <ul v-else-if="mobile" class="dist-mobile-list">
          <li v-for="qr in mobileRows" :key="qr.trace_code" class="dist-card dist-mobile-card">
            <div class="dist-card-heading">
              <span class="material-icons dist-icon" aria-hidden="true">qr_code_2</span>
              <h3>{{ SPECIES_LABELS[qr.species] || 'Thủy sản' }}</h3>
              <span class="dist-badge" :data-state="qr.display_status">{{ labels[qr.display_status] }}</span>
            </div>
            <dl class="dist-card-codes">
              <div><dt>Mã QR</dt><dd><CopyCode :code="qr.trace_code" /></dd></div>
              <div><dt>Mã lô</dt><dd><CopyCode :code="qr.lot_code" /></dd></div>
              <div><dt>Mã chuyến</dt><dd><CopyCode :code="qr.transport_code" /></dd></div>
            </dl>
            <dl class="dist-card-facts">
              <div><dt>Nguồn gốc</dt><dd>{{ qr.origin || '—' }}</dd></div>
              <div><dt>Khối lượng</dt><dd>{{ qr.packaging ? kg.format(qr.packaging.quantity) + ' kg' : '—' }}</dd></div>
              <div v-if="qr.packaging?.specification"><dt>Quy cách đóng gói</dt><dd>{{ qr.packaging.specification }}</dd></div>
              <div><dt>Phát hành</dt><dd>{{ date(qr.created_at, true) }}</dd></div>
              <div><dt>Hạn công khai</dt><dd>{{ qr.public_expires_at ? date(qr.public_expires_at, true) : 'Không giới hạn' }}</dd></div>
              <div v-if="qr.public_expires_at && ['ACTIVE', 'EXPIRING'].includes(qr.display_status)"><dt>Còn lại</dt><dd>{{ qrTimeLeft(qr, now) }}</dd></div>
            </dl>
            <div class="dist-card-actions">
              <RouterLink class="dist-primary" :to="{ name: 'distributor-qr-detail', params: { traceCode: qr.trace_code } }">
                Xem chi tiết<span class="material-icons" aria-hidden="true">chevron_right</span>
              </RouterLink>
            </div>
          </li>
        </ul>
        <div v-else class="dist-table-wrap" role="region" aria-label="Bảng mã QR" tabindex="0">
          <table class="dist-table dist-list-table">
            <thead><tr><th scope="col">Mã QR</th><th scope="col">Lô và chuyến</th><th scope="col">Sản phẩm và nguồn</th><th scope="col">Đóng gói</th><th scope="col">Phát hành</th><th scope="col">Hạn công khai</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr></thead>
            <tbody>
              <tr v-for="qr in result.items" :key="qr.trace_code">
                <td><div class="dist-product"><span class="material-icons dist-icon" aria-hidden="true">qr_code_2</span><CopyCode :code="qr.trace_code" /></div></td>
                <td><div><CopyCode :code="qr.lot_code" /><small><CopyCode :code="qr.transport_code" /></small></div></td>
                <td><div><strong>{{ SPECIES_LABELS[qr.species] || '—' }}</strong><small>{{ qr.origin || '—' }}</small></div></td>
                <td><div><strong>{{ qr.packaging ? kg.format(qr.packaging.quantity) + ' kg' : '—' }}</strong><small>{{ qr.packaging?.specification }}</small></div></td>
                <td>{{ date(qr.created_at, true) }}</td>
                <td>{{ qr.public_expires_at ? date(qr.public_expires_at, true) : 'Không giới hạn' }}<small v-if="qr.public_expires_at && ['ACTIVE', 'EXPIRING'].includes(qr.display_status)">{{ qrTimeLeft(qr, now) }}</small></td>
                <td data-label="Trạng thái"><span class="dist-badge" :data-state="qr.display_status">{{ labels[qr.display_status] }}</span></td>
                <td data-label="Thao tác"><RouterLink class="dist-link" :to="{ name: 'distributor-qr-detail', params: { traceCode: qr.trace_code } }">Chi tiết →</RouterLink></td>
              </tr>
            </tbody>
          </table>
        </div>
      </DistributorFilters>
      <aside class="dist-aside dist-stack">
        <section v-if="result" class="dist-card dist-pad dist-stack">
          <SectionHeading icon="verified_user" title="Sức khỏe mã QR" tone="success" description="Phân bố theo trạng thái công khai." />
          <div v-if="distributionTotal" class="health">
            <div class="health-ring" :style="{ background: ring }" role="img" :aria-label="`${publicShare}% mã đang công khai, gồm mã sắp hết hạn`">
              <div><strong>{{ publicShare }}%</strong><small>Công khai</small></div>
            </div>
            <ul class="health-legend">
              <li v-for="item in distribution" :key="item.state">
                <i :style="{ background: item.color }" aria-hidden="true"></i>
                <span>{{ item.state === 'ACTIVE' ? 'Còn trên 72 giờ hoặc vô hạn' : item.label }}</span><strong>{{ kg.format(item.count) }}</strong>
              </li>
            </ul>
          </div>
          <EmptyState v-else title="Chưa có mã QR để thống kê" />
        </section>
        <section class="dist-card dist-pad dist-stack">
          <SectionHeading icon="schedule" title="Sắp hết hạn" tone="warning" description="Mã sẽ hết hạn trong 72 giờ." />
          <LoadingState v-if="alerts.loading.value" />
          <va-button v-else-if="alerts.error.value" preset="secondary" @click="alerts.load">Tải lại mã sắp hết hạn</va-button>
          <EmptyState v-else-if="!alerts.data.value?.expiring.length" class="dist-empty-compact" heading="h3" title="Không có mã sắp hết hạn" />
          <ul v-else class="dist-rows">
            <li v-for="item in alerts.data.value.expiring.slice(0, 4)" :key="item.trace_code"><RouterLink :to="{ name: 'distributor-qr-detail', params: { traceCode: item.trace_code } }">
              <span class="material-icons dist-icon" aria-hidden="true">qr_code_2</span><span class="dist-row-copy"><strong>{{ shortCode(item.lot_code) }}</strong><small>{{ date(item.public_expires_at, true) }}</small></span>
            </RouterLink></li>
          </ul>
          <RouterLink v-if="alerts.data.value?.expiring.length" class="dist-link" :to="{ query: { status: 'EXPIRING' } }">Xem tất cả →</RouterLink>
        </section>
        <section class="dist-card dist-pad dist-stack">
          <SectionHeading icon="bar_chart" title="Tình hình phát hành" description="Trong 30 ngày gần nhất." />
          <LoadingState v-if="issuance.loading.value" />
          <va-button v-else-if="issuance.error.value" preset="secondary" @click="issuance.load">Tải lại tình hình phát hành</va-button>
          <EmptyState v-else-if="!issuance.data.value?.total" title="Chưa phát hành mã QR trong kỳ" />
          <template v-else>
            <p><strong>{{ kg.format(issuance.data.value.total) }}</strong> mã đã phát hành</p>
            <ul v-if="issuanceSeries.length" class="issuance-chart" aria-label="Số mã mỗi 6 ngày">
              <li v-for="item in issuanceSeries" :key="item.from" :title="`${date(item.from)} – ${date(item.to)} · ${kg.format(item.count)} mã`">
                <strong>{{ kg.format(item.count) }}</strong>
                <div class="issuance-track" aria-hidden="true"><i :style="{ height: `${item.count * 100 / maxIssued}%` }"></i></div>
                <small>{{ date(item.from) }}</small>
              </li>
            </ul>
            <RouterLink v-else class="dist-link" :to="{ query: { from: startDay, to: endDay } }">Xem các mã phát hành trong kỳ →</RouterLink>
          </template>
        </section>
      </aside>
      </div>
    </div>
  </main>
</template>

<style scoped>
.qr-collection .dist-list-table { min-width: 770px; }
.qr-collection .dist-list-table th { white-space: normal; }
.qr-collection .dist-list-table .dist-link { white-space: nowrap; }
.qr-collection .dist-product .dist-icon { width: 28px; height: 28px; }
.qr-collection .dist-list-table :deep(.code summary) { font-size: 11px; }
@container (min-width: 930px) {
  .qr-collection :deep(.dist-kpis) { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}
@container (min-width: 930px) and (max-width: 1055px) {
  .qr-collection .dist-split { grid-template-columns: minmax(0, 1fr); }
  .qr-collection .dist-aside { grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: start; }
}
.health { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 13px; }
.health-ring { display: grid; flex: 0 0 112px; width: 112px; height: 112px; place-items: center; border-radius: 50%; }
.health-ring > div { display: grid; place-content: center; width: 84px; height: 84px; border-radius: 50%; background: var(--app-surface); text-align: center; }
.health-ring strong { font-size: 23px; }
.health-ring small { font-size: 11px; }
.health-legend { display: grid; gap: 8px; flex: 1 1 132px; margin: 0; padding: 0; list-style: none; }
.health-legend li { display: grid; grid-template-columns: 8px minmax(0, 1fr) auto; align-items: center; gap: 6px; font-size: 12px; }
.health-legend i { width: 8px; height: 8px; border-radius: 50%; }
.issuance-chart { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; margin: 0; padding: 0; list-style: none; text-align: center; }
.issuance-chart li { display: grid; justify-items: center; gap: 4px; font-size: 12px; }
.issuance-chart small { color: var(--app-muted); font-size: 11px; }
.issuance-track { display: flex; align-items: end; justify-content: center; width: 100%; height: 58px; border-bottom: 1px solid var(--app-line); background: var(--app-surface-muted); }
.issuance-track i { width: min(55%, 28px); border-radius: 5px 5px 0 0; background: var(--app-primary-dark); }
</style>
