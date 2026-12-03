<script setup lang="ts">
import { computed } from 'vue'
import { VaButton } from 'vuestic-ui'
import PageHeader from '../../components/PageHeader.vue'
import LoadingState from '../../components/LoadingState.vue'
import EmptyState from '../../components/EmptyState.vue'
import DistributorFilters from './DistributorFilters.vue'
import CopyCode from './CopyCode.vue'
import { SPECIES_LABELS } from '../../types'
import { date, kg, labels, useCollection, type DistributorQr } from './workspace'

const collection = useCollection<DistributorQr>('qr')
const { result, loading, error, load } = collection
const states = ['ACTIVE', 'EXPIRING', 'EXPIRED', 'CLOSED', 'REVOKED']
const summary = computed(() => {
  const counts = result.value?.counts || {}
  return [
    { key: '', title: 'Tổng số mã QR', count: Object.values(counts).reduce((a, b) => a + b, 0), icon: 'qr_code_2' },
    { key: 'ACTIVE', title: labels.ACTIVE, count: (counts.ACTIVE || 0) + (counts.EXPIRING || 0), icon: 'visibility' },
    ...['EXPIRING', 'EXPIRED', 'CLOSED'].map((key, i) => ({ key, title: labels[key], count: counts[key] || 0, icon: ['schedule', 'timer_off', 'lock'][i] })),
  ]
})
</script>

<template>
  <main class="dist">
    <PageHeader title="Danh sách mã QR" description="Quản lý công khai hồ sơ truy xuất và nhãn theo từng chuyến đã đóng gói.">
      <template #actions>
        <va-button preset="secondary" icon="refresh" :loading="loading" @click="load">Làm mới</va-button>
        <RouterLink class="dist-primary" :to="{ name: 'distributor-labels' }"><span class="material-icons" aria-hidden="true">print</span> In nhãn sản phẩm</RouterLink>
      </template>
    </PageHeader>
    <div class="dist-stack">
      <div v-if="result" class="dist-kpis">
        <RouterLink v-for="card in summary" :key="card.key" class="dist-card dist-kpi" :to="{ query: { status: card.key || undefined } }">
          <i class="material-icons" aria-hidden="true">{{ card.icon }}</i><strong>{{ kg.format(card.count) }}</strong><span>{{ card.title }}</span>
          <small v-if="card.key === 'ACTIVE'" class="dist-muted">Gồm mã sắp hết hạn</small>
        </RouterLink>
      </div>
      <DistributorFilters :collection="collection" :states="states" item-label="mã QR" date-label="Ngày phát hành">
        <p v-if="error" class="dist-error" role="alert">{{ error }}</p>
        <LoadingState v-else-if="loading" />
        <EmptyState v-else-if="!result?.items.length" title="Không có mã QR phù hợp" description="Có thể phát hành từ hồ sơ đã đóng gói và kiểm định." />
        <div v-else class="dist-table-wrap">
          <table class="dist-table dist-responsive">
            <thead><tr><th scope="col">Mã QR</th><th scope="col">Lô và chuyến</th><th scope="col">Sản phẩm và nguồn</th><th scope="col">Đóng gói</th><th scope="col">Phát hành</th><th scope="col">Hạn công khai</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr></thead>
            <tbody>
              <tr v-for="qr in result.items" :key="qr.trace_code">
                <td data-label="Mã QR"><CopyCode :code="qr.trace_code" /></td>
                <td data-label="Lô và chuyến"><div><strong>{{ qr.lot_code }}</strong><small>{{ qr.transport_code }}</small></div></td>
                <td data-label="Sản phẩm"><div>{{ SPECIES_LABELS[qr.species] || '—' }}<small>{{ qr.origin || '—' }}</small></div></td>
                <td data-label="Đóng gói"><div>{{ qr.packaging ? kg.format(qr.packaging.quantity) + ' kg' : '—' }}<small>{{ qr.packaging?.specification }}</small></div></td>
                <td data-label="Phát hành">{{ date(qr.created_at) }}</td>
                <td data-label="Hạn công khai">{{ qr.public_expires_at ? date(qr.public_expires_at, true) : 'Không giới hạn' }}</td>
                <td data-label="Trạng thái"><span class="dist-badge" :data-state="qr.display_status">{{ labels[qr.display_status] }}</span></td>
                <td data-label="Thao tác"><RouterLink class="dist-link" :to="{ name: 'distributor-qr-detail', params: { traceCode: qr.trace_code } }">Chi tiết →</RouterLink></td>
              </tr>
            </tbody>
          </table>
        </div>
      </DistributorFilters>
    </div>
  </main>
</template>
