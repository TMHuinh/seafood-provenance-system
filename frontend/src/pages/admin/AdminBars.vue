<script setup lang="ts">
import { computed } from 'vue'
import { number } from './admin-data'

const props = defineProps<{
  items: { id?: string; label: string; value: number }[]
  horizontal?: boolean
  empty?: string
}>()
const maximum = computed(() => Math.max(1, ...props.items.map(point => point.value)))
</script>

<template>
  <p v-if="!items.length" class="admin-chart-empty">{{ empty || 'Chưa có dữ liệu trong kỳ.' }}</p>
  <ol v-else :class="['admin-bars', { 'admin-bars--horizontal': horizontal }]" :aria-label="horizontal ? 'Sản lượng theo cơ sở' : 'Sản lượng theo thời gian'">
    <li v-for="item in items" :key="item.id ?? item.label" :style="{ '--bar-size': (item.value / maximum * 100) + '%' }">
      <span class="bar-label">{{ item.label }}</span>
      <span class="bar-track" aria-hidden="true"><span></span></span>
      <strong>{{ number(item.value) }} <small>kg</small></strong>
    </li>
  </ol>
</template>

<style scoped>
.admin-chart-empty { align-self: center; display: grid; place-items: center; min-height: 172px; color: var(--app-muted); text-align: center; font-size: 13px; }
.admin-bars { display: flex; align-items: stretch; gap: 8px; list-style: none; min-width: 0; min-height: 168px; margin: 0; padding: 4px 0 0; overflow-x: auto; }
.admin-bars li { flex: 1 0 61px; display: grid; grid-template-rows: auto 1fr auto; min-width: 0; justify-items: center; text-align: center; column-gap: 7px; }
.admin-bars strong { grid-row: 1; padding-bottom: 4px; font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.admin-bars small { color: var(--app-muted); font-size: 10px; }
.bar-label { grid-row: 3; color: var(--app-muted); padding-block: 5px 0; font-size: 11px; overflow-wrap: anywhere; }
.bar-track { grid-row: 2; position: relative; display: flex; align-items: end; justify-content: center; width: 100%; min-height: 120px; border-bottom: 1px solid var(--app-line); background: repeating-linear-gradient(to top, transparent 0 calc(25% - 1px), var(--app-line) calc(25% - 1px) 25%); }
.bar-track span { width: min(52px,65%); height: var(--bar-size); border-radius: 6px 6px 0 0; background: var(--app-primary); }
.admin-bars--horizontal { display: grid; gap: 12px; min-height: 0; overflow: visible; }
.admin-bars--horizontal li { display: grid; grid-template-columns: minmax(70px, 1fr) minmax(30px, 1.2fr) auto; grid-template-rows: auto; gap: 9px; justify-items: unset; align-items: center; text-align: start; }
.admin-bars--horizontal strong, .admin-bars--horizontal .bar-label, .admin-bars--horizontal .bar-track { grid-row: auto; padding: 0; }
.admin-bars--horizontal .bar-track { background: var(--app-primary-soft); align-items: center; justify-content: start; min-height: 7px; border: 0; border-radius: 6px; }
.admin-bars--horizontal .bar-track span { width: var(--bar-size); height: 7px; border-radius: 6px; }
</style>
