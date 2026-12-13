<script setup lang="ts">
import PageHeader from '../../components/PageHeader.vue'
defineProps<{ title: string; description?: string }>()
</script>
<template>
  <main class="admin-page">
    <div class="admin-page-heading">
      <slot name="breadcrumbs" />
      <PageHeader class="admin-heading" :title="title" :description="description">
        <template v-if="$slots.actions" #actions><slot name="actions" /></template>
      </PageHeader>
    </div>
    <slot />
  </main>
</template>
<style src="./admin.css"></style>
