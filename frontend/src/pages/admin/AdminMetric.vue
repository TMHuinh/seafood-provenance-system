<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
defineProps<{ label: string; value: string | number; icon: string; note?: string; tone?: string; to?: RouteLocationRaw }>()
</script>

<template>
  <component :is="to ? 'RouterLink' : 'div'" class="admin-kpi" v-bind="to ? { to } : {}">
    <span class="material-icons admin-kpi-icon" :data-tone="tone" aria-hidden="true">{{ icon }}</span>
    <div class="admin-kpi-body">
      <span class="admin-kpi-label">{{ label }}</span>
      <strong>{{ value }}</strong>
      <small v-if="note" class="admin-muted">{{ note }}</small>
    </div>
  </component>
</template>
