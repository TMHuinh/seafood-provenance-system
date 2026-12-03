<script setup lang="ts" generic="T">
import CollectionToolbar from '../../components/CollectionToolbar.vue'
import { SPECIES_LABELS } from '../../types'
import { labels, type useCollection } from './workspace'

const props = defineProps<{ collection: ReturnType<typeof useCollection<T>>; states: string[]; itemLabel: string; dateLabel?: string }>()
const value = (event: Event) => (event.target as HTMLInputElement).value
</script>

<template>
  <CollectionToolbar class="dist-card dist-pad" board
    :query="collection.search.value" :status="collection.query.value.status"
    :statuses="states.map(value => ({ value, label: labels[value] || value }))"
    :page="collection.result.value?.page ?? 1" :page-size="collection.result.value?.pageSize ?? 15"
    :total="collection.result.value?.total ?? 0" :loading="collection.loading.value"
    :label="itemLabel" :extra-filters-active="['origin', 'species', 'from', 'to'].some(key => Boolean(collection.query.value[key]))"
    @update:query="collection.updateSearch" @update:status="collection.update('status', $event)"
    @update:page="collection.update('page', String($event))" @clear="props.collection.clear">
    <template #filters>
      <label>Nguồn gốc<select :value="collection.query.value.origin || ''" @change="collection.update('origin', value($event))">
        <option value="">Tất cả nguồn</option>
        <option v-for="origin in collection.result.value?.origins" :key="origin">{{ origin }}</option>
      </select></label>
      <label>Loại thủy sản<select :value="collection.query.value.species || ''" @change="collection.update('species', value($event))">
        <option value="">Tất cả loại</option>
        <option v-for="(label, code) in SPECIES_LABELS" :key="code" :value="code">{{ label }}</option>
      </select></label>
      <label>{{ dateLabel || 'Ngày chuyến' }} từ<input type="date" :value="collection.query.value.from || ''" @change="collection.update('from', value($event))" /></label>
      <label>Đến ngày<input type="date" :value="collection.query.value.to || ''" @change="collection.update('to', value($event))" /></label>
    </template>
    <slot />
  </CollectionToolbar>
</template>
