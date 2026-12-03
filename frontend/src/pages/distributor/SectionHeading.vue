<script setup lang="ts">
defineProps<{ icon: string; title: string; description?: string; id?: string; tone?: string }>()
</script>

<template>
  <header class="dist-section-heading">
    <span class="material-icons dist-icon" :data-tone="tone" aria-hidden="true">{{ icon }}</span>
    <div>
      <h2 :id="id">{{ title }}</h2>
      <p v-if="description" class="dist-muted">{{ description }}</p>
    </div>
    <slot />
  </header>
</template>
