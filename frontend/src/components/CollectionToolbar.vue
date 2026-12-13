<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { VaButton, VaIcon, VaInput, VaSelect } from 'vuestic-ui'
import FarmingDialog from './farming/FarmingDialog.vue'
defineOptions({ inheritAttrs: false })
const props = withDefaults(
  defineProps<{
    query: string
    status?: string
    statuses?: { value: string; label: string }[]
    total: number
    page: number
    pageSize: number
    loading?: boolean
    label?: string
    searchPlaceholder?: string
    extraFiltersActive?: boolean
    board?: boolean
    compactStatuses?: boolean
    vuestic?: boolean
    quickStatusValues?: string[]
    statusCounts?: Record<string, number>
    searchIcon?: boolean
    farmer?: boolean
    filterSheet?: boolean
  }>(),
  {
    status: '',
    statuses: () => [],
    loading: false,
    label: 'bản ghi',
    searchPlaceholder: 'Tìm theo mã hoặc tên…',
    compactStatuses: false,
    vuestic: false,
    quickStatusValues: () => [],
  },
)
const emit = defineEmits<{
  'update:query': [value: string]
  'update:status': [value: string]
  'update:page': [value: number]
  clear: []
}>()
const pages = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)))
const filtersOpen = ref(false)
const filtersId = useId()
const statusTabs = ref<HTMLElement>()
const moreTabs = ref(false)
function measureTabs() {
  const tabs = statusTabs.value
  moreTabs.value = Boolean(tabs && tabs.scrollLeft + tabs.clientWidth < tabs.scrollWidth - 2)
}

watch(statusTabs, (tabs, _, onCleanup) => {
  if (!props.farmer || !tabs) return
  const observer = new ResizeObserver(measureTabs)
  observer.observe(tabs)
  onCleanup(() => observer.disconnect())
  measureTabs()
})

watch(() => [props.status, props.filterSheet ? statusTabs.value : undefined], () => {
  const tabs = statusTabs.value
  const active = tabs?.querySelector<HTMLElement>('[aria-pressed="true"]')
  if ((!props.farmer && !props.filterSheet) || !tabs || !active) return
  const start = active.offsetLeft
  const end = start + active.offsetWidth
  if (start < tabs.scrollLeft) tabs.scrollLeft = start
  else if (end > tabs.scrollLeft + tabs.clientWidth - 18) tabs.scrollLeft = end - tabs.clientWidth + 26
}, { flush: 'post' })
const quickStatusOptions = computed(() => props.quickStatusValues.length
  ? props.statuses.filter(option => props.quickStatusValues.includes(option.value))
  : props.statuses)
watch(() => props.filterSheet, (enabled) => { if (!enabled) filtersOpen.value = false })
const statusOptions = computed(() => [{ value: '', label: 'Tất cả trạng thái' }, ...props.statuses])
function clearFilters() {
  emit('update:query', '')
  emit('update:status', '')
  emit('clear')
}
</script>
<template>
  <div v-bind="$attrs" class="collection-toolbar" :class="{ 'collection-board': board && !farmer, 'farmer-collection': farmer }">
    <div v-if="board && statuses.length && !(farmer && compactStatuses)" :class="farmer ? 'farmer-tabs-frame' : 'collection-filter-contents'">
      <div ref="statusTabs" class="status-tabs" role="group" aria-label="Lọc theo trạng thái" @scroll.passive="farmer && measureTabs()">
        <button type="button" :aria-pressed="!status" @click="emit('update:status', '')">Tất cả<span v-if="statusCounts"> ({{ (statusCounts[''] ?? 0).toLocaleString('vi-VN') }})</span></button>
        <button v-for="option in quickStatusOptions" :key="option.value" type="button"
          :aria-pressed="status === option.value" @click="emit('update:status', option.value)">
          {{ option.label }}<span v-if="statusCounts && (!filterSheet || statusCounts[option.value] !== undefined)"> ({{ (statusCounts[option.value] ?? 0).toLocaleString('vi-VN') }})</span>
        </button>
      </div>
      <span v-if="farmer && moreTabs" class="farmer-tabs-more" aria-hidden="true"><VaIcon name="chevron_right" /></span>
    </div>
    <div class="filters">
      <label v-if="!vuestic" :class="{ 'farmer-search': farmer }"
        ><span :class="{ 'farmer-visually-hidden': farmer }">Tìm kiếm</span><VaIcon v-if="farmer" name="search" aria-hidden="true" /><input
          type="search"
          :value="query"
          :placeholder="searchPlaceholder"
          @input="emit('update:query', ($event.target as HTMLInputElement).value)"
      /></label>
      <va-input v-else :model-value="query" type="search" label="Tìm kiếm" input-aria-label="Tìm kiếm" :placeholder="searchPlaceholder"
        @update:model-value="emit('update:query', String($event ?? ''))">
        <template v-if="searchIcon" #prependInner><span class="material-icons" aria-hidden="true">search</span></template>
      </va-input>
      <button v-if="farmer && (compactStatuses || $slots.filters)" type="button" class="farmer-filter-toggle"
        :aria-expanded="filtersOpen" :aria-controls="filtersId" @click="filtersOpen = !filtersOpen">
        <VaIcon name="tune" aria-hidden="true" /> Bộ lọc
      </button>
      <button v-if="filterSheet" type="button" class="dist-button dist-filter-toggle" aria-haspopup="dialog"
        :aria-expanded="filtersOpen" :aria-controls="filtersId" @click="filtersOpen = true">
        <VaIcon name="tune" aria-hidden="true" /><span class="dist-sr-only">Bộ lọc</span>
      </button>
      <component :is="filterSheet ? FarmingDialog : 'div'"
        v-bind="filterSheet ? { modelValue: filtersOpen, title: 'Bộ lọc', id: filtersId, class: 'dist-sheet dist-filter-sheet' }
          : { id: farmer ? filtersId : undefined, class: farmer ? ['farmer-filter-controls', { 'is-open': filtersOpen }] : 'collection-filter-contents' }"
        @update:model-value="filtersOpen = $event">
        <slot name="status-filter">
        <label v-if="(!board || compactStatuses) && statuses.length && !vuestic">
          Trạng thái
          <select :value="status" @change="emit('update:status', ($event.target as HTMLSelectElement).value)">
            <option value="">Tất cả trạng thái</option>
            <option v-for="option in statuses" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
        </label>
        <va-select v-if="(!board || compactStatuses) && statuses.length && vuestic"
          :model-value="status" :options="statusOptions" value-by="value" text-by="label" label="Trạng thái" input-aria-label="Trạng thái"
          @update:model-value="emit('update:status', String($event ?? ''))" />
        </slot>
        <slot name="filters" />
        <template v-if="filterSheet" #actions>
          <VaButton @click="filtersOpen = false">Xong</VaButton>
        </template>
      </component>
      <button v-if="board && (query || status || extraFiltersActive)" type="button" class="clear-filters" @click="clearFilters">
        Xóa bộ lọc
      </button>
    </div>
    <div v-if="board && $slots.default" class="collection-results"><slot /></div>
    <div class="collection-navigation">
      <div class="collection-count">
        <span role="status">
          <template v-if="loading">Đang tải danh sách…</template>
          <template v-else-if="pages > 1"
            >{{ ((page - 1) * pageSize + 1).toLocaleString('vi-VN') }}–{{
              Math.min(page * pageSize, total).toLocaleString('vi-VN')
            }}
            / {{ total.toLocaleString('vi-VN') }} {{ label }}</template
          >
          <template v-else>{{ total.toLocaleString('vi-VN') }} {{ label }}</template>
        </span>
        <button
          v-if="!board && (query || status || extraFiltersActive)"
          type="button"
          class="clear-filters"
          @click="clearFilters"
        >
          Xóa bộ lọc
        </button>
      </div>
      <nav v-if="pages > 1" aria-label="Phân trang danh sách">
        <span class="page-indicator">Trang {{ page }} / {{ pages }}</span
        ><button
          type="button"
          :disabled="loading || page <= 1"
          @click="emit('update:page', page - 1)"
        >
          ← Trước</button
        ><button
          type="button"
          :disabled="loading || page >= pages"
          @click="emit('update:page', page + 1)"
        >
          Sau →
        </button>
      </nav>
    </div>
  </div>
  <slot v-if="!board" />
</template>
<style scoped>
.collection-toolbar {
  display: grid;
  gap: var(--app-space-3);
  margin: 0 0 var(--app-space-6);
  padding: 0;
  color: var(--app-muted);
}
.filters,
.collection-navigation,
nav {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}
.filters label {
  display: grid;
  gap: 8px;
  flex: 1;
  min-width: 150px;
  font-size: var(--app-text-xs);
  font-weight: 500;
}
.filters label:first-child {
  flex: 2;
}
.filters input,
.filters select {
  width: 100%;
  min-height: var(--app-control-height);
  padding: 10px 14px;
  border: 1px solid var(--app-control-line);
  border-radius: var(--app-control-radius);
  background: var(--app-surface);
  color: var(--app-ink);
  font: inherit;
  font-size: var(--app-text-base);
}
.collection-navigation {
  justify-content: space-between;
  font-size: 13px;
  border-top: 1px solid var(--app-line);
  padding-top: var(--app-space-3);
}
button {
  min-height: var(--app-control-height);
  padding: 8px 14px;
  border: 1px solid var(--app-line);
  border-radius: 8px;
  background: var(--app-surface);
  color: var(--app-primary-dark);
  cursor: pointer;
  font: inherit;
  font-weight: 600;
  transition: background 0.15s ease;
}
button:hover:not(:disabled) {
  background: var(--app-primary-soft);
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
.page-indicator {
  margin-right: 4px;
}
.collection-count {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  min-height: var(--app-control-height);
}
.clear-filters {
  border: 0;
  background: transparent;
  padding-inline: 4px;
  text-decoration: underline;
  text-underline-offset: 3px;
}
input:focus-visible,
select:focus-visible,
button:focus-visible {
  outline: 3px solid var(--app-primary);
  outline-offset: 3px;
}
.collection-toolbar.collection-board {
  min-width: 0;
  gap: 0;
  border: 1px solid var(--app-line);
  border-radius: var(--app-radius);
  background: var(--app-surface);
}
.collection-filter-contents { display: contents; }
.collection-board :is(.status-tabs, .filters, .collection-navigation) {
  padding: 12px clamp(12px, 2vw, 20px);
}
.collection-board .status-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  border-bottom: 1px solid var(--app-line);
}
.collection-board .status-tabs button {
  border-color: transparent;
  color: var(--app-muted);
}
.collection-board .status-tabs button[aria-pressed="true"] {
  background: var(--app-primary-soft);
  color: var(--app-primary-dark);
}
.collection-board .filters {
  align-items: flex-end;
}
.collection-board .collection-results {
  min-width: 0;
  color: var(--app-ink);
}
@media (max-width: 600px) {
  .filters {
    align-items: stretch;
    flex-direction: column;
  }
  .collection-navigation {
    align-items: flex-start;
    flex-direction: column;
  }
  .filters input,
  .filters select {
    font-size: 16px;
  }
  .collection-board .filters {
    align-items: stretch;
  }
  .collection-board .clear-filters {
    align-self: flex-start;
  }
}
</style>
