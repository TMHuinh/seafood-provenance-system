<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import { kg } from './workspace'

defineProps<{ items: { title: string; count: number; icon: string; state?: string; to: RouteLocationRaw }[] }>()
</script>

<template>
  <div class="dist-kpis" aria-label="Chỉ số hoạt động">
    <RouterLink v-for="item in items" :key="item.title" :to="item.to" class="dist-card dist-kpi" :data-state="item.state">
      <i class="material-icons" aria-hidden="true">{{ item.icon }}</i>
      <strong>{{ kg.format(item.count) }}</strong>
      <span>{{ item.title }}</span>
    </RouterLink>
  </div>
</template>
