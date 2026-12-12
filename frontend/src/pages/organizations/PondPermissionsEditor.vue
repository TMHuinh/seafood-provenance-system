<script setup lang="ts">
import { computed, ref } from 'vue'
import { VaButton, VaIcon } from 'vuestic-ui'
import FarmingDialog from '../../components/farming/FarmingDialog.vue'
import { permissionLabels, type PondAction, type PondGrant, type WorkspacePond } from './model'
import { updatePondGrants } from './staff-permissions'

const props = defineProps<{
  ponds: WorkspacePond[]
  grants: PondGrant[]
  disabled?: boolean
  openPond?: string
}>()
const emit = defineEmits<{ 'update:grants': [value: PondGrant[]] }>()
const grantedPonds = computed(() => new Map(props.grants.map(grant => [grant.pondId, grant.actions])))
const removingRead = ref<WorkspacePond>()
const groups: { label: string; actions: PondAction[] }[] = [
  { label: 'Vụ nuôi', actions: ['BATCH_CREATE', 'BATCH_EDIT'] },
  { label: 'Nhật ký', actions: ['LOG_CREATE', 'LOG_EDIT', 'LOG_CONFIRM'] },
  { label: 'Thu hoạch', actions: ['HARVEST_CREATE', 'HARVEST_EDIT', 'HARVEST_CONFIRM'] },
  { label: 'Vận chuyển', actions: ['TRANSPORT_CREATE'] },
]

function toggle(pondId: string, action: PondAction, event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  if (action === 'READ' && !checked) {
    ;(event.target as HTMLInputElement).checked = true
    removingRead.value = props.ponds.find(pond => pond.pondId === pondId)
    return
  }
  emit('update:grants', updatePondGrants(props.grants, pondId, action, checked))
}

function confirmRemoveRead() {
  if (!removingRead.value) return
  emit('update:grants', updatePondGrants(props.grants, removingRead.value.pondId, 'READ', false))
  removingRead.value = undefined
}
</script>

<template>
  <div v-if="ponds.length" class="pond-permissions">
    <details v-for="pond in ponds" :key="pond.pondId" class="permission-pond"
      :open="openPond === pond.pondId || ponds.length === 1 || undefined">
      <summary>
        <span class="permission-icon"><VaIcon name="water" aria-hidden="true" /></span>
        <span class="permission-identity"><strong>{{ pond.name }}</strong><small>{{ pond.code }}</small></span>
        <span class="permission-count">{{ grantedPonds.get(pond.pondId)?.length || 0 }} quyền</span>
        <VaIcon class="permission-chevron" name="expand_more" aria-hidden="true" />
      </summary>
      <fieldset class="permission-body" :aria-label="`Quyền tại ${pond.name}`" :disabled="disabled">
        <label class="org-choice permission-read">
          <input type="checkbox" :checked="grantedPonds.get(pond.pondId)?.includes('READ')"
            @change="toggle(pond.pondId, 'READ', $event)" />
          <span>{{ permissionLabels.READ }}<small>Quyền xem cho phép giao ao và mở các quyền thao tác.</small></span>
        </label>
        <div class="permission-grid">
          <fieldset v-for="group in groups" :key="group.label"
            :disabled="!grantedPonds.get(pond.pondId)?.includes('READ')">
            <legend>{{ group.label }}</legend>
            <label v-for="action in group.actions" :key="action" class="org-choice">
              <input type="checkbox" :checked="grantedPonds.get(pond.pondId)?.includes(action)"
                @change="toggle(pond.pondId, action, $event)" />
              <span>{{ permissionLabels[action] }}</span>
            </label>
          </fieldset>
        </div>
      </fieldset>
    </details>
  </div>
  <p v-else class="org-muted">Cơ sở của nhân viên chưa có ao để phân quyền.</p>
  <FarmingDialog :model-value="Boolean(removingRead)" class="permission-confirm" title="Bỏ quyền xem ao"
    @update:model-value="value => { if (!value) removingRead = undefined }">
    <p>Bỏ quyền xem tại <strong>{{ removingRead?.name }}</strong> cũng bỏ mọi quyền thao tác tại ao này trong bản nháp. Thay đổi chỉ áp dụng sau khi lưu.</p>
    <template #actions>
      <VaButton preset="secondary" autofocus @click="removingRead = undefined">Quay lại</VaButton>
      <VaButton color="danger" @click="confirmRemoveRead">Bỏ quyền xem</VaButton>
    </template>
  </FarmingDialog>
</template>

<style scoped>
.pond-permissions { display: grid; gap: .75rem; }
.permission-pond { border: 1px solid var(--app-line); border-radius: 12px; background: var(--app-surface); }
.permission-pond[open] { border-color: #88c9be; }
.permission-pond summary {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: .65rem;
  min-height: 60px;
  padding: .65rem .85rem;
  list-style: none;
  border-radius: inherit;
}
.permission-pond summary::-webkit-details-marker { display: none; }
.permission-pond summary:focus-visible { outline: 2px solid var(--app-primary); outline-offset: -2px; }
.permission-pond[open] summary { background: var(--app-primary-soft); border-radius: 11px 11px 0 0; }
.permission-pond[open] .permission-chevron { transform: rotate(180deg); }
.permission-icon {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--app-primary) 11%, var(--app-surface));
  color: var(--app-primary-dark, var(--app-primary));
}
.permission-identity { display: grid; gap: .15rem; min-width: 0; overflow-wrap: anywhere; }
.permission-identity small, .permission-count { color: var(--app-muted); }
.permission-count { padding: 4px 8px; border-radius: 999px; background: var(--app-canvas); white-space: nowrap; font-size: 12px; font-weight: 650; }
.permission-body { min-width: 0; margin: 0; border: 0; border-top: 1px solid var(--app-line); padding: .85rem; }
.permission-read { font-weight: 700; padding: 6px 9px; margin-bottom: 8px; border-radius: 8px; background: var(--app-canvas); }
.permission-read small { display: block; color: var(--app-muted); font-weight: 400; }
.permission-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 185px), 1fr)); gap: .75rem; }
.permission-grid fieldset { min-width: 0; padding: .35rem .55rem; border-radius: 8px; border: 1px solid var(--app-line); }
.permission-grid legend { margin-inline: .15rem; padding-inline: .3rem; color: var(--app-primary-dark); font-weight: 650; }
.permission-grid :disabled .org-choice { cursor: default; color: var(--app-muted); }
@media (max-width: 700px) {
  .permission-pond summary { padding-inline: 9px; gap: 6px; }
  .permission-body { padding: 9px; }
  .permission-body .org-choice, .permission-confirm :deep(.va-button) { min-height: 48px; }
}
</style>
