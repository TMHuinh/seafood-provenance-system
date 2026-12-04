<script setup lang="ts">
import { ref, watch } from 'vue'
const props = defineProps<{ src: string; alt: string; caption: string }>()
const failed = ref(false)
const dialog = ref<HTMLDialogElement | null>(null)
const preview = ref(false)
watch(() => props.src, () => { failed.value = false })

function openPreview(event: MouseEvent) {
  if (!dialog.value || failed.value || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  preview.value = true
  dialog.value.showModal()
}
</script>

<template>
  <figure class="trace-image">
    <a :href="src" target="_blank" rel="noopener noreferrer"
      :aria-label="failed ? `${caption} — mở ảnh gốc trong tab mới` : `Xem ${caption}`"
      :aria-haspopup="failed ? undefined : 'dialog'" @click="openPreview">
      <img v-if="!failed" :src="src" :alt="alt" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="failed = true" />
      <span v-else class="image-fallback" role="status">Không tải được ảnh. Bấm để thử mở ảnh gốc.</span>
      <span class="image-caption"><span>{{ caption }}</span><span class="image-action">{{ failed ? 'Xem ảnh gốc ↗' : 'Xem ảnh ↗' }}</span></span>
    </a>
    <figcaption>Ảnh do đơn vị cung cấp, minh họa cho bản ghi này.</figcaption>
    <dialog ref="dialog" :aria-label="caption" @click.self="dialog?.close()" @close="preview = false">
      <div class="preview">
        <img v-if="preview" :src="src" :alt="alt" referrerpolicy="no-referrer" />
        <div class="preview-controls">
          <a :href="src" target="_blank" rel="noopener noreferrer">Xem ảnh gốc ↗</a>
          <button type="button" @click="dialog?.close()">Đóng ảnh</button>
        </div>
      </div>
    </dialog>
  </figure>
</template>

<style scoped>
.trace-image { width: 100%; max-width: 560px; margin: 16px 0 8px; }
.trace-image > a { display: block; overflow: hidden; border: 1px solid var(--app-line); border-radius: 10px; color: var(--app-ink); background: var(--app-canvas); text-decoration: none; }
.trace-image a:hover { border-color: var(--app-primary); }
.trace-image a:focus-visible { outline: 3px solid var(--app-primary); outline-offset: 4px; }
.trace-image img { display: block; width: 100%; aspect-ratio: 16 / 10; max-height: 320px; object-fit: contain; }
.image-caption { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 12px; padding: 14px 16px; font-size: 12px; font-weight: 600; }
.image-action { color: var(--app-primary); }
.image-fallback { display: block; padding: 24px 16px; font-size: 13px; }
figcaption { margin-top: 6px; color: var(--app-muted); font-size: 12px; line-height: 1.6; }
dialog { width: min(92vw, 720px); max-height: 90dvh; margin: auto; padding: 0; border: 1px solid var(--app-line); border-radius: 12px; background: var(--app-surface); color: var(--app-ink); }
dialog::backdrop { background: color-mix(in srgb, var(--app-sidebar) 62%, transparent); }
.preview { padding: 10px; }
.preview img { aspect-ratio: auto; max-height: 67dvh; }
.preview-controls { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 8px; }
.preview-controls a, .preview-controls button { display: grid; place-items: center; min-height: 44px; padding: 0 10px; color: var(--app-primary-dark); }
.preview-controls button { border: 1px solid var(--app-line); border-radius: 8px; background: var(--app-canvas); cursor: pointer; }
@media print { .trace-image { break-inside: avoid; } .image-action { display: none; } }
</style>
