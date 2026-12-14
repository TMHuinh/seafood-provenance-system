<script setup lang="ts">
import { computed } from 'vue'
import BlockchainIntegrity from './BlockchainIntegrity.vue'
import IntegritySummary from './IntegritySummary.vue'
import IntegrityStatus from './IntegrityStatus.vue'
import { formatVietnamDate } from '../utils/vietnam-date'
import type { IntegrityGroup } from './integrity-status'

const props = defineProps<{ groups: IntegrityGroup[]; description: string; loading?: boolean }>()
const checks = computed(() => props.groups.flatMap(group => group.checks))
const latest = computed(() => checks.value.reduce<string | null>((time, { check }) => {
  return check.checkedAt && Date.parse(check.checkedAt) > (time ? Date.parse(time) : -Infinity) ? check.checkedAt : time
}, null))
</script>

<template>
  <section class="integrity-panel" :aria-busy="loading" aria-label="Đối soát Blockchain">
    <header class="panel-heading">
      <span class="panel-icon material-icons" aria-hidden="true">verified_user</span>
      <div>
        <h3>Đối soát Blockchain</h3>
        <p>{{ description }}</p>
      </div>
      <slot name="action" />
    </header>
    <div v-if="loading || checks.length" class="panel-body">
      <IntegrityStatus v-if="loading" status="VERIFYING" role="status" />
      <template v-if="checks.length">
        <IntegritySummary :statuses="checks.map(({ check }) => check.verificationStatus)" />
        <p v-if="latest" class="latest">
          <span class="material-icons" aria-hidden="true">schedule</span>
          Lần kiểm tra gần nhất <time :datetime="latest">{{ formatVietnamDate(latest, true) }}</time>
        </p>
        <section v-for="group in groups" :key="group.label" class="checklist">
          <h4>{{ group.label }}</h4>
          <BlockchainIntegrity v-for="item in group.checks" :key="item.check.scope.kind"
            :check="item.check" :show-recording="item.showRecording" show-scope />
        </section>
      </template>
    </div>
  </section>
</template>

<style scoped>
.integrity-panel { min-width: 0; padding: .875rem 1rem; border: 1px solid var(--app-line); border-radius: 14px; background: var(--app-surface, white); }
.panel-heading { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem .75rem; }
.panel-heading > div { flex: 1 1 9rem; min-width: 0; }
.panel-icon { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 10px; color: var(--app-primary-dark); background: var(--app-primary-soft); font-size: 1.25rem; }
h3 { margin: 0; color: var(--app-ink); font-size: 1rem; }
p { margin: 0; color: var(--app-muted); font-size: .8125rem; }
.panel-body { display: grid; gap: .875rem; margin-top: .875rem; padding-top: .875rem; border-top: 1px solid var(--app-line); }
.latest { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem; font-variant-numeric: tabular-nums; }
.latest .material-icons { margin-right: .125rem; font-size: 1em; }
.checklist { min-width: 0; border-top: 1px solid var(--app-line); }
.checklist h4 { margin: .75rem 0 .25rem; color: var(--app-muted); font-size: .75rem; font-weight: 650; text-transform: uppercase; }
.checklist > .integrity-row + .integrity-row { border-top: 1px solid var(--app-line); }
</style>
