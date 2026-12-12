<script setup lang="ts">
defineProps<{ title: string; description: string; context?: string; overview?: boolean; headingId?: string }>()
</script>

<template>
  <header class="farmer-hero" :class="{ 'farmer-hero--overview': overview }">
    <div class="farmer-hero-copy">
      <p v-if="context" class="farmer-hero-context">{{ context }}</p>
      <component :is="headingId ? 'h2' : 'h1'" :id="headingId">{{ title }}</component>
      <p>{{ description }}</p>
    </div>
    <div v-if="$slots.actions" class="farmer-hero-actions"><slot name="actions" /></div>
  </header>
</template>
