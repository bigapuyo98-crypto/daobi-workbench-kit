<template>
  <div ref="rootRef" class="wb-collapsible-text" :class="{ 'is-expanded': expanded }">
    <div
      :id="bodyId"
      ref="bodyRef"
      class="wb-collapsible-text__body"
      :class="{ 'is-clamped': !expanded }"
      :style="clampStyle"
    >{{ text }}</div>
    <button
      v-if="overflow || expanded"
      type="button"
      class="wb-collapsible-text__toggle"
      :aria-expanded="expanded"
      :aria-controls="bodyId"
      @click="expanded = !expanded"
    >
      <span>{{ expanded ? collapseLabel : expandLabel }}</span>
      <svg
        class="wb-collapsible-text__chevron"
        :class="{ 'is-expanded': expanded }"
        viewBox="0 0 16 16"
        width="14"
        height="14"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M4 6l4 4 4-4"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'

export interface CollapsibleTextLabels {
  expand?: string
  collapse?: string
}

const props = withDefaults(defineProps<{
  text: string
  lines?: number
  labels?: CollapsibleTextLabels
}>(), {
  lines: 6,
})

const bodyId = useId()
const rootRef = ref<HTMLElement | null>(null)
const bodyRef = ref<HTMLElement | null>(null)
const expanded = ref(false)
const overflow = ref(false)

const safeLines = computed(() => Math.max(1, Math.floor(props.lines || 6)))
const expandLabel = computed(() => props.labels?.expand ?? '展开')
const collapseLabel = computed(() => props.labels?.collapse ?? '收起')
const clampStyle = computed(() => (expanded.value ? undefined : { '--wb-collapsible-lines': String(safeLines.value) }))

let lastWidth = -1
let observer: ResizeObserver | null = null

const measure = () => {
  const el = bodyRef.value
  if (!el) {
    overflow.value = false
    return
  }
  const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight)
  const nextOverflow = Number.isFinite(lineHeight) && lineHeight > 0
    ? el.scrollHeight > safeLines.value * lineHeight + 1
    : el.scrollHeight > el.clientHeight + 1
  overflow.value = nextOverflow
  if (!nextOverflow && expanded.value) {
    expanded.value = false
  }
}

const scheduleMeasure = () => {
  nextTick(measure)
}

watch(() => props.text, () => {
  expanded.value = false
  scheduleMeasure()
})

watch(safeLines, () => {
  scheduleMeasure()
})

onMounted(() => {
  scheduleMeasure()
  if (typeof ResizeObserver === 'function' && rootRef.value) {
    observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? rootRef.value?.clientWidth ?? 0
      if (Math.abs(width - lastWidth) < 0.5) return
      lastWidth = width
      measure()
    })
    observer.observe(rootRef.value)
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})
</script>

<style scoped>
:where(.wb-collapsible-text) {
  line-height: 1.5;
}

.wb-collapsible-text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
}

.wb-collapsible-text__body {
  width: 100%;
  min-width: 0;
  word-break: break-word;
  white-space: pre-wrap;
}

.wb-collapsible-text__body.is-clamped {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: var(--wb-collapsible-lines, 6);
  overflow: hidden;
}

.wb-collapsible-text__toggle {
  margin-top: 6px;
  padding: 2px 6px;
  border: none;
  border-radius: var(--wb-radius-xs, 4px);
  background: transparent;
  color: var(--wb-text-secondary, currentColor);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}

.wb-collapsible-text__toggle:hover {
  background: var(--wb-bg-hover, rgba(0, 0, 0, 0.04));
  color: var(--wb-text-primary, currentColor);
}

.wb-collapsible-text__toggle:focus-visible {
  outline: 2px solid var(--wb-brand, currentColor);
  outline-offset: 1px;
}

.wb-collapsible-text__chevron {
  transition: transform 0.16s ease;
}

.wb-collapsible-text__chevron.is-expanded {
  transform: rotate(180deg);
}

@media (prefers-reduced-motion: reduce) {
  .wb-collapsible-text__chevron {
    transition: none;
  }
}
</style>
