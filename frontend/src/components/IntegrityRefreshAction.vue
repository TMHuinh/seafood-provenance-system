<script setup lang="ts">
import { VaButton } from 'vuestic-ui'

defineProps<{ checked?: boolean; loading?: boolean; disabled?: boolean }>()
defineEmits<{ refresh: [] }>()
</script>

<template>
  <VaButton preset="secondary" type="button" icon="sync" :loading="loading" :disabled="disabled || loading" @click="$emit('refresh')">
    {{ checked ? 'Kiểm tra lại Blockchain' : 'Kiểm tra Blockchain' }}
  </VaButton>
</template>
