<script setup lang="ts">
import { computed, ref } from 'vue'
import { VaButton, VaIcon } from 'vuestic-ui'
import type { ProductionResponse } from '../../types/lots'
import { productionMonthWindow, quantity, speciesLabel } from './lot-utils'

const props = defineProps<{ result: ProductionResponse }>()
const windowOffset = ref(0)
const selectedMonth = ref('')
const hoverMonth = ref('')
const trend = computed(() => productionMonthWindow(props.result.byMonth, windowOffset.value))
const pinned = computed(() => trend.value.months.find(row => row.month === selectedMonth.value) ?? trend.value.months.at(-1))
const selected = computed(() => trend.value.months.find(row => row.month === hoverMonth.value) ?? pinned.value)
const monthLabel = (month: string) => `${month.slice(5)}/${month.slice(0, 4)}`
const chartTicks = computed(() => [4, 3, 2, 1, 0].map(tick => tick * trend.value.step))
const percentage = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 1 })
const species = computed(() => props.result.bySpecies.map(row => ({
  ...row,
  share: props.result.summary.quantity ? row.quantity / props.result.summary.quantity : 0,
  color: row.species === 'SHRIMP' ? '#087f75' : '#73c9b4',
})))
const donutPaint = computed(() => {
  if (!props.result.summary.quantity || !species.value.length) return 'var(--app-line)'
  if (species.value.length === 1) return species.value[0]!.color
  let start = 0
  const stops = species.value.map(row => {
    const from = start
    start += row.share * 100
    return `${row.color} ${from}% ${start}%`
  })
  return `conic-gradient(${stops.join(', ')})`
})
</script>

<template>
  <div class="production-charts">
    <section class="production-panel trend-panel" aria-labelledby="production-trend">
      <header class="chart-heading">
        <h2 id="production-trend"><VaIcon name="bar_chart" aria-hidden="true" /> Sản lượng theo tháng</h2>
        <span><i class="trend-swatch" aria-hidden="true" /> Sản lượng (kg)</span>
      </header>
      <figure v-if="trend.months.length" class="farmer-yield">
        <figcaption class="month-detail" aria-live="polite">
          <template v-if="selected">
            <time :datetime="selected.month">Tháng {{ monthLabel(selected.month) }}</time>
            <strong>{{ quantity(selected.quantity) }} kg</strong>
            <span>{{ quantity(selected.harvestCount) }} lần thu hoạch</span>
          </template>
        </figcaption>
        <div class="farmer-yield-plot">
          <div class="farmer-yield-axis" aria-hidden="true">
            <span v-for="tick in chartTicks" :key="tick">{{ quantity(tick) }}</span>
          </div>
          <ul class="farmer-yield-bars" aria-label="Sản lượng từng tháng">
            <li v-for="row in trend.months" :key="row.month">
              <button class="farmer-yield-track" type="button" :aria-pressed="pinned?.month === row.month"
                :aria-label="`Tháng ${monthLabel(row.month)}, ${quantity(row.quantity)} kg, ${quantity(row.harvestCount)} lần thu hoạch`"
                @mouseenter="hoverMonth = row.month" @mouseleave="hoverMonth = ''"
                @focus="selectedMonth = row.month" @click="selectedMonth = row.month">
                <span class="farmer-yield-bar" :style="{ '--bar-height': row.quantity / (trend.step * 4) * 100 + '%' }" aria-hidden="true" />
                <span class="month-label" aria-hidden="true">{{ row.month.slice(5) }}/{{ row.month.slice(2, 4) }}</span>
              </button>
            </li>
          </ul>
        </div>
      </figure>
      <p v-else class="chart-empty">Chưa có số liệu theo tháng.</p>
      <nav v-if="trend.hasOlder || trend.hasNewer" class="chart-navigation" aria-label="Chọn khoảng tháng trên biểu đồ">
        <VaButton preset="secondary" size="small" icon="chevron_left" :disabled="!trend.hasOlder" @click="windowOffset++">Tháng cũ hơn</VaButton>
        <VaButton preset="secondary" size="small" icon-right="chevron_right" :disabled="!trend.hasNewer" @click="windowOffset--">Tháng mới hơn</VaButton>
      </nav>
    </section>

    <section class="production-panel composition-panel" aria-labelledby="production-composition">
      <header class="chart-heading">
        <h2 id="production-composition"><VaIcon name="donut_large" aria-hidden="true" /> Cơ cấu theo loài nuôi</h2>
      </header>
      <div class="composition-content">
        <div class="production-donut" :style="{ background: donutPaint }">
          <div><strong>{{ quantity(result.summary.quantity) }} kg</strong><span>Tổng sản lượng</span></div>
        </div>
        <ul v-if="species.length" class="composition-legend" aria-label="Sản lượng theo loài nuôi">
          <li v-for="row in species" :key="row.species">
            <i :style="{ background: row.color }" aria-hidden="true" />
            <div><strong>{{ speciesLabel(row.species) }}</strong><span>{{ quantity(row.quantity) }} kg</span></div>
            <span>{{ result.summary.quantity > 0 ? percentage.format(row.share) : '—' }}</span>
          </li>
        </ul>
        <p v-else class="chart-empty">Chưa có số liệu theo loài nuôi.</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.production-charts { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr); gap: 14px; }
.chart-heading { display: flex; align-items: center; justify-content: space-between; gap: 6px 12px; flex-wrap: wrap; margin-bottom: 12px; }
.chart-heading h2 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 17px; }
.chart-heading .va-icon { flex: none; color: var(--app-primary-dark); font-size: 22px; }
.chart-heading > span { display: flex; align-items: center; gap: 6px; color: var(--app-muted); font-size: 12px; }
.trend-swatch, .composition-legend i { flex: none; width: 10px; height: 10px; border-radius: 3px; background: var(--app-primary); }
.month-detail { display: flex; align-items: baseline; flex-wrap: wrap; gap: 3px 10px; padding: 7px 9px; margin-bottom: 15px; border-radius: 8px; background: var(--app-primary-soft); color: var(--app-primary-dark); overflow-wrap: anywhere; }
.month-detail strong { font-size: 14px; }
.farmer-yield-plot { --plot-height: clamp(132px, 19vh, 188px); }
.farmer-yield-axis { max-width: 9ch; overflow-wrap: anywhere; font-size: 11px; }
.farmer-yield-track { display: grid; grid-template-rows: var(--plot-height) 25px; justify-items: center; align-items: end; width: 100%; height: auto; padding: 0; border: 0; border-radius: 5px; background: transparent; color: var(--app-muted); font: inherit; cursor: pointer; }
.farmer-yield-track .farmer-yield-bar, .farmer-yield-bars li:last-child .farmer-yield-bar { width: min(78%, 58px); min-height: 0; background: linear-gradient(180deg, #219a87, #a1dfcf); }
.farmer-yield-bars .farmer-yield-track:is(:hover, :focus-visible, [aria-pressed='true']) .farmer-yield-bar { background: var(--app-primary-dark); }
.month-label { align-self: center; font-size: 11px; }
.chart-navigation { display: flex; justify-content: flex-end; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.chart-navigation :deep(.va-button) { min-height: 44px; }
.composition-panel { display: flex; flex-direction: column; }
.composition-content { display: flex; flex: 1; flex-wrap: wrap; align-items: center; justify-content: center; gap: 14px; }
.production-donut { display: grid; place-items: center; width: clamp(116px, 11vw, 170px); aspect-ratio: 1; border-radius: 50%; }
.production-donut > div { display: grid; place-content: center; width: 73%; aspect-ratio: 1; padding: 4px; border-radius: 50%; background: var(--app-surface); color: var(--app-muted); text-align: center; font-size: 11px; overflow-wrap: anywhere; }
.production-donut strong { color: var(--app-ink); font-size: clamp(13px, 1.25vw, 18px); line-height: 1.1; font-variant-numeric: tabular-nums; }
.composition-legend { flex: 1 1 136px; max-width: 270px; min-width: 0; margin: 0; padding: 0; list-style: none; }
.composition-legend li { display: flex; align-items: flex-start; gap: 8px; padding-block: 8px; font-size: 13px; overflow-wrap: anywhere; }
.composition-legend li + li { border-top: 1px solid var(--app-line); }
.composition-legend i { margin-top: 4px; }
.composition-legend li div { display: grid; flex: 1; min-width: 0; }
.composition-legend span, .chart-empty { color: var(--app-muted); }
@media (max-width: 960px) { .production-charts { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 700px) {
  .chart-navigation { justify-content: space-between; }
  .chart-navigation :deep(.va-button) { min-height: 48px; }
}
</style>
