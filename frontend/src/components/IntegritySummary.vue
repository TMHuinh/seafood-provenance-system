<script setup lang="ts">
import { computed } from 'vue'
import IntegrityStatus from './IntegrityStatus.vue'
import { integrityCounts, integrityState, integrityStatuses, type IntegrityStatus as Status } from './integrity-status'

const props = defineProps<{ statuses: Status[]; progress?: boolean; pending?: boolean }>()
const counts = computed(() => integrityCounts(props.statuses))
const total = computed(() => props.statuses.length)
const remaining = computed(() => total.value - counts.value.MATCH - counts.value.MISMATCH)
const state = computed(() => integrityState(props.pending ? [...props.statuses, 'VERIFYING'] : props.statuses))
const headline = computed(() => state.value === 'MISMATCH' ? 'Hồ sơ có sai lệch' : integrityStatuses[state.value].label)
const publicStatuses = computed(() => (Object.keys(integrityStatuses) as Status[])
  .filter(status => status !== 'UNCHECKED' || counts.value.UNCHECKED > 0))
</script>

<template>
  <div v-if="progress" class="progress-summary">
    <div class="progress-heading" role="status" aria-atomic="true">
      <div>
        <p>Tiến độ đối soát</p>
        <strong>{{ counts.MATCH }}/{{ total }}</strong>
        <span> phạm vi khớp dữ liệu</span>
      </div>
      <IntegrityStatus :status="state" :label="headline" />
    </div>
    <progress v-if="total" :max="total" :value="counts.MATCH" aria-label="Số phạm vi khớp dữ liệu" />
    <ul class="progress-counts">
      <li v-for="status in publicStatuses" :key="status" :class="{ zero: counts[status] === 0 }">
        <IntegrityStatus :status="status" :label="`${counts[status]} ${integrityStatuses[status].count}`" />
      </li>
    </ul>
  </div>
  <dl v-else class="internal-counts" role="status" aria-atomic="true">
    <div><dt>Khớp dữ liệu</dt><dd class="matched">{{ counts.MATCH }}/{{ total }}</dd></div>
    <div><dt>Sai lệch</dt><dd :class="{ mismatch: counts.MISMATCH }">{{ counts.MISMATCH }}</dd></div>
    <div><dt>Chưa xác thực</dt><dd>{{ remaining }}</dd></div>
  </dl>
</template>

<style scoped>
.progress-summary { display: grid; gap: .75rem; }
.progress-heading { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, min(42%, 10rem)); align-items: center; gap: .5rem; }
.progress-heading > .integrity-status { justify-self: end; }
.progress-heading p, .progress-heading > div > span { margin: 0; color: var(--app-muted); font-size: .8125rem; }
.progress-heading strong, dd { font-size: 1.375rem; font-weight: 700; font-variant-numeric: tabular-nums; }
.progress-heading strong { color: var(--app-primary-dark); }
progress { display: block; appearance: none; width: 100%; height: 6px; border: 0; border-radius: 999px; background: var(--app-line); accent-color: var(--app-primary); }
progress::-webkit-progress-bar { background: var(--app-line); border-radius: 999px; }
progress::-webkit-progress-value { background: var(--app-primary); border-radius: 999px; }
progress::-moz-progress-bar { background: var(--app-primary); border-radius: 999px; }
.progress-counts, .internal-counts { display: grid; gap: .5rem 1rem; padding: 0; margin: 0; }
.progress-counts { grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.75rem), 1fr)); list-style: none; }
.zero .integrity-status { color: var(--app-muted); }
.internal-counts { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.internal-counts > div { display: grid; grid-row: span 2; grid-template-rows: subgrid; row-gap: .125rem; }
dt { color: var(--app-muted); font-size: .8125rem; }
dd { margin: 0; color: var(--app-ink); }
.matched { color: var(--app-success); }
.mismatch { color: var(--app-danger); }
</style>
