<script setup lang="ts" generic="T extends { id: string | number }">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{
  items: readonly T[]
  columnCount: (width: number, viewportWidth: number, gap: number) => number
}>()
const wall = ref<HTMLElement>()
let cards: HTMLElement[] = []
let observer: ResizeObserver
let frame = 0

function layout() {
  const root = wall.value!
  const width = root.clientWidth
  if (!width) return
  const style = getComputedStyle(root)
  const columns = props.columnCount(width, window.innerWidth, parseFloat(style.columnGap) || 0)
  const gap = parseFloat(style.rowGap) || 0
  root.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`
  cards.forEach((card, index) => { card.style.gridColumnStart = String(index % columns + 1) })

  // 边框盒实测值包含字号缩放，写回 CSS 间距前换算为布局像素，保留小数。
  const zoom = root.currentCSSZoom || parseFloat(getComputedStyle(document.documentElement).zoom) || 1
  const heights = cards.map(card => card.getBoundingClientRect().height / zoom)
  const offsets = Array<number>(columns).fill(0)
  cards.forEach((card, index) => {
    const column = index % columns
    card.style.marginTop = `${offsets[column]}px`
    offsets[column] += heights[index] + gap
  })
}

function scheduleLayout() {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    layout()
  })
}

function observeCards() {
  const root = wall.value!
  observer.disconnect()
  observer.observe(root)
  cards = Array.from(root.children) as HTMLElement[]
  for (const card of cards) observer.observe(card, { box: 'border-box' })
  layout()
}

onMounted(() => {
  observer = new ResizeObserver(scheduleLayout)
  observeCards()
  window.addEventListener('resize', scheduleLayout)
})
watch(() => props.items.map(item => item.id), observeCards, { flush: 'post' })
onBeforeUnmount(() => {
  window.removeEventListener('resize', scheduleLayout)
  cancelAnimationFrame(frame)
  observer.disconnect()
})
</script>

<template>
  <section ref="wall" class="masonry-card-wall">
    <slot v-for="item in items" :key="item.id" :item="item" />
  </section>
</template>

<style scoped>
.masonry-card-wall { display: grid; align-items: start; }
.masonry-card-wall > :slotted(*) { grid-row: 1; min-width: 0; }
</style>
