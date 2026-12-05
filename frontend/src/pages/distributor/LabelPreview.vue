<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { brandLogoUrl, labelArt, labelColors, type LabelConfig, type LabelGroup, type LabelSnapshot } from './labels'

const props = defineProps<{ configuration: LabelConfig; snapshot: LabelSnapshot; group: LabelGroup; thumbnail?: boolean }>()
const emit = defineEmits<{ overflow: [boolean] }>()
const canvas = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
const fontsReady = ref(false)
onMounted(async () => { await document.fonts.ready; fontsReady.value = true })
const art = computed(() => {
  const font = fontsReady.value ? '"Be Vietnam Pro"' : 'sans-serif'
  return labelArt(props.configuration, props.snapshot, props.group, (value, size, bold) => {
    if (!canvas) return value.length * size * .55
    canvas.font = `${bold ? 700 : 400} ${size * 10}px ${font}`
    return canvas.measureText(value).width / 10
  })
})
watch(() => art.value.overflow, value => { if (!props.thumbnail) emit('overflow', value) }, { immediate: true })
</script>

<template>
  <div class="label-preview" :aria-hidden="thumbnail || undefined">
    <svg :viewBox="`0 0 ${art.width} ${art.height}`" role="img" aria-label="Bản xem trước nhãn có mã QR">
      <rect width="100%" height="100%" fill="#fff" />
      <rect v-if="art.classic" y="0" width="100%" height="1.3" fill="#08766b" />
      <template v-for="(shape, index) in art.shapes" :key="'shape-' + index">
        <path v-if="'d' in shape" :d="shape.d" :fill="shape.fill" :transform="`translate(${shape.x} ${shape.y}) scale(${shape.scale})`" />
        <rect v-else :x="shape.x" :y="shape.y" :width="shape.width" :height="shape.height" :fill="shape.fill" />
      </template>
      <image :href="brandLogoUrl" :x="art.logo.x" :y="art.logo.y" :width="art.logo.size" :height="art.logo.size" preserveAspectRatio="xMidYMid meet" />
      <text v-for="(line, index) in art.texts" :key="'text-' + index" :x="line.x" :y="line.y"
        :font-size="line.size" :font-weight="line.bold ? 700 : 400" :fill="labelColors[line.ink]">{{ line.value }}</text>
      <rect :x="art.qr.x" :y="art.qr.y" :width="art.qr.size" :height="art.qr.size" fill="#fff" />
      <path :d="art.qr.cells.map(cell => `M${cell.x} ${cell.y}h${art.qr.module}v${art.qr.module}h-${art.qr.module}z`).join('')" fill="#111" shape-rendering="crispEdges" />
    </svg>
    <p v-if="art.overflow && !thumbnail" class="dist-error" role="alert">Nội dung vượt vùng in. Hãy rút gọn hoặc chọn khổ lớn hơn.</p>
  </div>
</template>

<style scoped>
.label-preview { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; gap: 12px; width: 100%; }
svg { display: block; width: min(100%, 310px); max-height: 560px; border: 1px solid #e0e9ed; border-radius: 4px; background: #fff; overflow: hidden; box-shadow: 0 4px 18px rgb(16 47 59 / 12%); font-family: 'Be Vietnam Pro', sans-serif; }
</style>
