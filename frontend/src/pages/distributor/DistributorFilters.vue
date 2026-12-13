<script setup lang="ts" generic="T">
import { computed, inject, ref } from 'vue'
import CollectionToolbar from '../../components/CollectionToolbar.vue'
import VietnamDateField from '../../components/VietnamDateField.vue'
import { SPECIES_LABELS } from '../../types'
import { labels, type useCollection } from './workspace'

const props = defineProps<{ collection: ReturnType<typeof useCollection<T>>; states: string[]; itemLabel: string; dateLabel?: string }>()
const mobile = inject('distributorMobile', ref(false))
const quickStatusValues = computed(() => mobile.value ? props.states : props.itemLabel === 'chuyến hàng' ? ['PLANNING', 'IN_TRANSIT', 'PENDING', 'DELIVERED']
  : props.itemLabel === 'hồ sơ' ? ['WAITING', 'READY', 'ISSUED'] : ['ACTIVE', 'EXPIRING'])
const statusCounts = computed(() => {
  const counts = props.collection.result.value?.counts
  if (!counts) return undefined
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0)
  // The receipts endpoint aggregates display status. The received outcomes have no separate totals.
  const availableCounts = Object.fromEntries(props.states.filter(state => !['FULL', 'PARTIAL'].includes(state))
    .map(state => [state, counts[state] ?? 0]))
  return { ...availableCounts, '': total, ...(props.itemLabel === 'mã QR'
    ? { ACTIVE: (counts.ACTIVE || 0) + (counts.EXPIRING || 0) } : {}) }
})
const originOptions = computed(() => [
  { value: '', label: 'Tất cả nguồn' },
  ...(props.collection.result.value?.origins || []).map(origin => ({ value: origin, label: origin })),
])
const speciesOptions = [
  { value: '', label: 'Tất cả loại thủy sản' },
  ...Object.entries(SPECIES_LABELS).map(([value, label]) => ({ value, label })),
]
</script>

<template>
  <CollectionToolbar class="dist-card dist-pad dist-filters" board vuestic search-icon
    :query="collection.search.value" :status="collection.query.value.status"
    :statuses="states.map(value => ({ value, label: labels[value] || value }))"
    :filter-sheet="mobile" :quick-status-values="quickStatusValues" :status-counts="statusCounts"
    :search-placeholder="itemLabel === 'mã QR' ? 'Mã QR, mã lô, mã chuyến hoặc nguồn nuôi…' : 'Mã chuyến, mã lô hoặc nguồn gửi…'"
    :page="collection.result.value?.page ?? 1" :page-size="collection.result.value?.pageSize ?? 15"
    :total="collection.result.value?.total ?? 0" :loading="collection.loading.value"
    :label="itemLabel" :extra-filters-active="['origin', 'species', 'from', 'to'].some(key => Boolean(collection.query.value[key]))"
    @update:query="collection.updateSearch" @update:status="collection.update('status', $event)"
    @update:page="collection.update('page', String($event))" @clear="props.collection.clear">
    <template #status-filter>
      <label class="dist-field">Trạng thái
        <select aria-label="Trạng thái" :value="collection.query.value.status || ''" @change="collection.update('status', ($event.target as HTMLSelectElement).value)">
          <option value="">Tất cả trạng thái</option>
          <option v-for="state in states" :key="state" :value="state">{{ labels[state] || state }}</option>
        </select>
      </label>
    </template>
    <template #filters>
      <label class="dist-field">Nguồn gốc
        <select :value="collection.query.value.origin || ''" @change="collection.update('origin', ($event.target as HTMLSelectElement).value)">
          <option v-for="option in originOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </label>
      <label class="dist-field">Loại thủy sản
        <select :value="collection.query.value.species || ''" @change="collection.update('species', ($event.target as HTMLSelectElement).value)">
          <option v-for="option in speciesOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </label>
      <VietnamDateField class="dist-field" :label="`${dateLabel || 'Ngày chuyển'} từ`"
        :inline-calendar="mobile" :max="collection.query.value.to" :model-value="collection.query.value.from || ''"
        @update:model-value="collection.update('from', $event)" />
      <VietnamDateField class="dist-field" label="Đến ngày"
        :inline-calendar="mobile" :min="collection.query.value.from" :model-value="collection.query.value.to || ''"
        @update:model-value="collection.update('to', $event)" />
    </template>
    <slot />
  </CollectionToolbar>
</template>
