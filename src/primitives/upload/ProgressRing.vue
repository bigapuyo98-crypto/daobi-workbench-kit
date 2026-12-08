<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  /** 确定态进度 0..1 */
  value?: number
  size?: number
  stroke?: number
  indeterminate?: boolean
  /** 传入 label 时作为可访问 progressbar 暴露；未传时保持纯装饰 aria-hidden */
  label?: string
}>(), {
  value: 0,
  size: 20,
  stroke: 2.5,
  indeterminate: false,
  label: undefined,
})

const clampedValue = computed(() => Math.min(1, Math.max(0, props.value)))
const radius = computed(() => (props.size - props.stroke) / 2)
const circumference = computed(() => 2 * Math.PI * radius.value)
const dasharray = computed(() =>
  props.indeterminate
    ? `${circumference.value * 0.25} ${circumference.value * 0.75}`
    : `${circumference.value}`,
)
const dashoffset = computed(() =>
  props.indeterminate ? 0 : circumference.value * (1 - clampedValue.value),
)
const hasAccessibleLabel = computed(() => Boolean(props.label && props.label.trim()))
</script>

<template>
  <svg
    class="progress-ring"
    :class="{ 'progress-ring--indeterminate': indeterminate }"
    :width="size"
    :height="size"
    :viewBox="`0 0 ${size} ${size}`"
    :role="hasAccessibleLabel ? 'progressbar' : undefined"
    :aria-label="hasAccessibleLabel ? label : undefined"
    :aria-valuemin="hasAccessibleLabel ? 0 : undefined"
    :aria-valuemax="hasAccessibleLabel ? 100 : undefined"
    :aria-valuenow="hasAccessibleLabel && !indeterminate ? Math.round(clampedValue * 100) : undefined"
    :aria-hidden="hasAccessibleLabel ? undefined : 'true'"
  >
    <circle
      class="progress-ring-track"
      :cx="size / 2"
      :cy="size / 2"
      :r="radius"
      :stroke-width="stroke"
    />
    <circle
      v-if="indeterminate || clampedValue > 0"
      class="progress-ring-value"
      :cx="size / 2"
      :cy="size / 2"
      :r="radius"
      :stroke-width="stroke"
      :stroke-dasharray="dasharray"
      :stroke-dashoffset="dashoffset"
    />
  </svg>
</template>

<style scoped>
.progress-ring {
  display: block;
  transform: rotate(-90deg);
}

.progress-ring--indeterminate {
  animation: wb-progress-ring-spin 1s linear infinite;
}

.progress-ring-track,
.progress-ring-value {
  fill: none;
}

.progress-ring-track {
  stroke: color-mix(in srgb, currentColor 18%, transparent);
}

.progress-ring-value {
  stroke: currentColor;
  stroke-linecap: round;
  transition: stroke-dashoffset var(--wb-motion-slow) ease;
}

@keyframes wb-progress-ring-spin {
  from { transform: rotate(-90deg); }
  to { transform: rotate(270deg); }
}

@media (prefers-reduced-motion: reduce) {
  .progress-ring--indeterminate {
    animation: none;
  }

  .progress-ring-value {
    transition: none;
  }
}
</style>
