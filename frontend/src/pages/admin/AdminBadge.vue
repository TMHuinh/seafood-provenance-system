<script setup lang="ts">
import { label, tone } from './admin-data'
defineProps<{ status: string; text?: string }>()
</script>
<template><span class="admin-badge" :data-tone="tone(status)">{{ text || label(status) }}</span></template>
