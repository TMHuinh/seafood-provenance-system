<script setup lang="ts">
import { VaIcon } from 'vuestic-ui'

defineProps<{ metrics: { label: string; value: number | string; icon: string; tone?: string }[] }>()
const number = new Intl.NumberFormat('vi-VN')
</script>

<template>
  <dl class="farmer-metrics" :class="{ 'farmer-metrics--three': metrics.length === 3 }">
    <div v-for="metric in metrics" :key="metric.label" :data-tone="metric.tone">
      <span class="farmer-metric-icon"><VaIcon :name="metric.icon" size="1em" aria-hidden="true" /></span>
      <dt>{{ metric.label }}</dt>
      <dd>{{ typeof metric.value === 'number' ? number.format(metric.value) : metric.value }}</dd>
    </div>
  </dl>
</template>
