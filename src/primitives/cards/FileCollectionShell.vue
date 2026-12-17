<script setup lang="ts">
import { computed, ref } from 'vue'
import FileViewToggle, { type FileViewMode } from './FileViewToggle.vue'

const props = defineProps<{ hideToggle?: boolean }>()
defineSlots<{
  heading?(): unknown
  default(props: { grid: boolean }): unknown
}>()
const viewMode = ref<FileViewMode>('list')
const grid = computed(() => !props.hideToggle && viewMode.value === 'grid')
</script>

<template>
  <div class="file-results">
    <div v-if="!hideToggle" class="file-results__toolbar">
      <slot name="heading" />
      <FileViewToggle v-model="viewMode" />
    </div>
    <div class="results-list" :class="{ 'file-results__grid': grid }">
      <slot :grid="grid" />
    </div>
  </div>
</template>

<style scoped>
.file-results { min-width: 0; }
.file-results__toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 4px; }
.file-results__toolbar > :last-child { margin-inline-start: auto; }
.results-list { display: flex; flex-direction: column; min-width: 0; gap: 3px; }
.file-results__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 184px), 1fr)); gap: 8px; }
</style>
