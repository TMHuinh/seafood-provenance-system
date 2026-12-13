<script setup lang="ts">
import { computed } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { number } from './admin-data'

type Segment = { label: string; value: number; color: string; to?: RouteLocationRaw }
const props = defineProps<{ items: Segment[]; label: string; unit?: string }>()
const total = computed(() => props.items.reduce((sum, item) => sum + item.value, 0))
const gradient = computed(() => {
  if (!total.value) return 'var(--app-line)'
  let start = 0
  const stops = props.items.filter(item => item.value).map(item => {
    const end = start + (item.value / total.value * 100)
    const stop = `${item.color} ${start}% ${end}%`
    start = end
    return stop
  })
  return `conic-gradient(${stops.join(',')})`
})
</script>

<template>
  <div class="admin-breakdown">
    <div class="admin-ring" :style="{ background: gradient }" aria-hidden="true">
      <div><strong>{{ number(total) }}</strong><small>{{ label }}</small></div>
    </div>
    <ul>
      <li v-for="item in items" :key="item.label">
        <span class="swatch" :style="{backgroundColor: item.color}" aria-hidden="true"></span>
        <RouterLink v-if="item.to" :to="item.to">{{ item.label }}</RouterLink>
        <span v-else>{{ item.label }}</span>
        <strong>{{ number(item.value) }}<template v-if="unit"> {{ unit }}</template></strong>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.admin-breakdown { display: grid; grid-template-columns: auto minmax(0,1fr); align-items: center; gap: clamp(12px, 2vw, 24px); }
.admin-ring { width: clamp(104px, 11vw, 148px); aspect-ratio: 1; display: grid; place-items: center; padding: 12px; border-radius: 50%; }
.admin-ring div { display: grid; place-content: center; width: 100%; height: 100%; padding: 7px; text-align: center; border-radius: 50%; background: var(--app-surface); }
.admin-ring strong { font-size: 20px; letter-spacing: -.035em; line-height: 1.15; overflow-wrap: anywhere; }
.admin-ring small { margin-top: 3px; color: var(--app-muted); font-size: 10px; }
ul { list-style: none; display: grid; align-content: center; gap: 10px; margin: 0; padding: 0; }
li { display: grid; align-items: center; grid-template-columns: 8px minmax(0,1fr) auto; gap: 6px; font-size: 12px; }
li strong { white-space: nowrap; font-variant-numeric: tabular-nums; }
.swatch { width: 7px; height: 7px; border-radius: 50%; }
@media (min-width:761px) and (max-width:1140px) { .admin-breakdown { grid-template-columns: 1fr; } }
</style>
