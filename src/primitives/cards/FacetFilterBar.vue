<script setup lang="ts" generic="T extends string">
defineProps<{
  label: string
  options: readonly { value: T; label: string; muted?: boolean }[]
}>()
const selected = defineModel<T>({ required: true })
</script>

<template>
  <div class="facet-filter-bar" role="group" :aria-label="label">
    <slot />
    <button v-for="option in options" :key="option.value" type="button"
      :class="{ 'facet-filter-bar__muted': option.muted }" :aria-pressed="selected === option.value"
      @click="selected = option.value">{{ option.label }}</button>
  </div>
</template>

<style scoped>
.facet-filter-bar { display: flex; flex-wrap: wrap; align-items: center; gap: inherit; }
.facet-filter-bar__muted { opacity: .6; }
</style>
