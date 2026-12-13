<script setup lang="ts">
import LoadingState from '../../components/LoadingState.vue'
import EmptyState from '../../components/EmptyState.vue'
import { number, pageSize } from './admin-data'
withDefaults(defineProps<{ busy: boolean; error: string; count?: number; page?: number; empty?: string }>(),
  { page: 1, empty: 'Không có dữ liệu phù hợp.' })
const emit = defineEmits<{ retry: []; page: [page: number] }>()
</script>
<template>
  <section class="admin-results" :aria-busy="busy">
    <LoadingState v-if="busy" class="admin-state-loading" />
    <div v-else-if="error" class="admin-state" role="alert">
      <span class="material-icons admin-state-icon" aria-hidden="true">error_outline</span>
      <h2>Không tải được dữ liệu</h2><p>{{ error }}</p><button type="button" @click="emit('retry')">Thử lại</button>
    </div>
    <EmptyState v-else-if="count === 0 && page === 1" class="admin-empty" icon="search_off" :title="empty" />
    <slot v-else />
    <footer v-if="!busy && !error && count !== undefined && (count > 0 || page > 1)" class="admin-pagination">
      <span v-if="count && (page - 1) * pageSize < count">
        {{ number((page - 1) * pageSize + 1) }}–{{ number(Math.min(page * pageSize, count)) }} trên {{ number(count) }} kết quả
      </span>
      <span v-else>{{ number(count) }} kết quả</span>
      <nav aria-label="Phân trang">
        <button type="button" aria-label="Trang trước" :disabled="page <= 1" @click="emit('page', page - 1)"><span class="material-icons" aria-hidden="true">chevron_left</span></button>
        <span class="admin-current-page" aria-live="polite" :aria-label="`Trang ${page}`">{{ page }}</span>
        <button type="button" aria-label="Trang sau" :disabled="page * pageSize >= count" @click="emit('page', page + 1)"><span class="material-icons" aria-hidden="true">chevron_right</span></button>
      </nav>
    </footer>
  </section>
</template>
