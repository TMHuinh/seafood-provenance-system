<script setup lang="ts">
import { integrityStatuses, type IntegrityStatus } from './integrity-status'

defineProps<{ status: IntegrityStatus; label?: string }>()
</script>

<template>
  <span class="integrity-status" :data-status="status">
    <span class="material-icons" aria-hidden="true">{{ integrityStatuses[status].icon }}</span>
    <span>{{ label ?? integrityStatuses[status].label }}</span>
  </span>
</template>

<style scoped>
.integrity-status {
  display: inline-flex;
  align-items: baseline;
  gap: .375rem;
  max-width: 100%;
  color: var(--app-muted);
  font-size: .8125rem;
  font-weight: 600;
  line-height: 1.4;
}
.integrity-status .material-icons { flex: none; font-size: 1em; align-self: center; }
.integrity-status[data-status='MATCH'] { color: var(--app-success); }
.integrity-status[data-status='VERIFYING'] { color: var(--app-primary-dark); }
.integrity-status[data-status='MISMATCH'] { color: var(--app-danger); }
.integrity-status[data-status='UNAVAILABLE'] { color: var(--app-warning); }
@media (prefers-reduced-motion: no-preference) {
  .integrity-status[data-status='VERIFYING'] .material-icons { animation: integrity-spin 1.4s linear infinite; }
}
@keyframes integrity-spin { to { transform: rotate(1turn); } }
</style>
