<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import { VaIcon } from 'vuestic-ui'

export type DashboardRecord = {
  id: string
  title: string
  detail: string
  destination: RouteLocationRaw
  action?: string
}

defineProps<{ records: DashboardRecord[]; empty: string; icon?: string }>()
</script>

<template>
  <p v-if="!records.length" class="dashboard-muted">{{ empty }}</p>
  <ul v-else class="dashboard-records" :class="{ 'dashboard-records-with-icon': icon }">
    <li v-for="record in records" :key="record.id">
      <RouterLink :to="record.destination">
        <VaIcon v-if="icon" :name="icon" aria-hidden="true" class="dashboard-record-icon" />
        <span><strong>{{ record.title }}</strong><small>{{ record.detail }}</small></span>
        <span v-if="record.action" class="dashboard-record-action">{{ record.action }}</span>
        <VaIcon name="chevron_right" size="20px" aria-hidden="true" />
      </RouterLink>
    </li>
  </ul>
</template>
