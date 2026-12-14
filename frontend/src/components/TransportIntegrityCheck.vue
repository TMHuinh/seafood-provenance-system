<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import IntegrityPanel from './IntegrityPanel.vue'
import IntegrityRefreshAction from './IntegrityRefreshAction.vue'
import { notify } from './feedback'
import { api } from '../api/client'
import type { TransportIntegrity } from '../types/integrity'
import type { IntegrityGroup } from './integrity-status'

const props = defineProps<{ path: string; subject: object }>()
const emit = defineEmits<{ checked: [value: TransportIntegrity | undefined] }>()
const check = ref<TransportIntegrity>()
const loading = ref(false)
const groups = computed<IntegrityGroup[]>(() => {
  const result = check.value
  if (!result) return []
  const checks = [{ check: result.chain }, { check: result.current }]
  if (result.receipt) checks.push({ check: result.receipt })
  const groups: IntegrityGroup[] = [{ label: 'Vận chuyển & giao nhận', checks }]
  if (result.packaging) groups.push({
    label: 'Đóng gói & kiểm định',
    checks: [{ check: result.packaging.snapshot, showRecording: true }, { check: result.packaging.receipt }],
  })
  return groups
})
let version = 0
function clear() {
  ++version
  loading.value = false
  check.value = undefined
  emit('checked', undefined)
}
watch(() => [props.path, props.subject], clear)
onScopeDispose(clear)

async function verify() {
  if (loading.value) return
  const request = ++version
  loading.value = true
  try {
    const { integrity } = await api.get<{ integrity: TransportIntegrity }>(props.path)
    if (request === version) {
      check.value = integrity
      emit('checked', integrity)
    }
  } catch {
    if (request === version) notify('error', 'Không thể xác thực chuyến hàng. Vui lòng thử lại.')
  } finally { if (request === version) loading.value = false }
}
</script>

<template>
  <IntegrityPanel description="Tính toàn vẹn dữ liệu chuyến hàng" :groups="groups" :loading="loading">
    <template #action>
      <IntegrityRefreshAction :checked="Boolean(check)" :loading="loading" @refresh="verify" />
    </template>
  </IntegrityPanel>
</template>
