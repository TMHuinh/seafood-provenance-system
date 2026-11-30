<script setup lang="ts">
defineProps<{ title: string; label: string; items: { id: string; label: string; detail?: string }[]; selected: string; loading?: boolean; empty: string }>()
const emit = defineEmits<{ select: [id: string] }>()
</script>

<template>
  <section class="scope-stage" :aria-label="title" :aria-busy="loading">
    <div class="stage-heading"><h2>{{ title }}</h2><span>{{ label }}</span></div>
    <p v-if="loading" role="status">Đang tải…</p>
    <p v-else-if="!items.length" class="scope-empty">{{ empty }}</p>
    <ul v-else class="scope-options">
      <li v-for="item in items" :key="item.id">
        <button type="button" :aria-pressed="selected === item.id" @click="emit('select', item.id)">
          <span><strong>{{ item.label }}</strong><small v-if="item.detail">{{ item.detail }}</small></span>
          <span aria-hidden="true">{{ selected === item.id ? '✓' : '→' }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.scope-stage { min-width: 0; padding: var(--app-space-4); }
.stage-heading { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; margin-bottom: 12px; }
h2 { margin: 0; font-size: 1rem; color: var(--app-ink); }
.stage-heading span, .scope-empty, small { color: var(--app-muted); font-size: .875rem; }
.scope-options { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
button { width: 100%; min-height: 48px; display: flex; align-items: center; justify-content: space-between; gap: 12px; text-align: left; padding: 8px 10px; border: 1px solid transparent; border-radius: var(--app-control-radius); background: var(--app-canvas); color: var(--app-ink); font: inherit; cursor: pointer; overflow-wrap: anywhere; }
button:hover { background: var(--app-primary-soft); }
button[aria-pressed="true"] { border-color: var(--app-primary); background: var(--app-primary-soft); }
button:focus-visible { outline: 2px solid var(--app-primary); outline-offset: 2px; }
small { display: block; margin-top: 3px; }
</style>
