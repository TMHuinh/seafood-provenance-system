<script setup lang="ts">
import { onScopeDispose, ref, watch } from 'vue'
import { VaButton } from 'vuestic-ui'
import BlockchainIntegrity from './BlockchainIntegrity.vue'
import { notify } from './feedback'
import { api } from '../api/client'
import type { TransportIntegrity } from '../types/integrity'

const props = defineProps<{ path: string; subject: object }>()
const emit = defineEmits<{ checked: [value: TransportIntegrity | undefined] }>()
const check = ref<TransportIntegrity>()
const loading = ref(false)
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
  <div class="transport-integrity" :aria-busy="loading">
    <VaButton preset="secondary" icon="sync" :loading="loading" :disabled="loading" @click="verify">
      {{ check ? 'Kiểm tra lại Blockchain' : 'Kiểm tra Blockchain' }}
    </VaButton>
    <div v-if="check" aria-live="polite">
      <BlockchainIntegrity :check="check.chain" show-scope />
      <BlockchainIntegrity :check="check.current" show-scope />
      <BlockchainIntegrity v-if="check.receipt" :check="check.receipt" show-scope />
      <template v-if="check.packaging">
        <BlockchainIntegrity :check="check.packaging.snapshot" show-scope show-recording />
        <BlockchainIntegrity :check="check.packaging.receipt" show-scope />
      </template>
    </div>
  </div>
</template>

<style scoped>
.transport-integrity { display: grid; justify-items: start; gap: 0.45rem; padding-block: 0.4rem; }
</style>
