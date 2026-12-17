<script setup lang="ts">
import { ViewListIcon, ViewModuleIcon } from 'tdesign-icons-vue-next'

export type FileViewMode = 'list' | 'grid'

withDefaults(defineProps<{
  listLabel?: string
  gridLabel?: string
  groupLabel?: string
}>(), {
  listLabel: '列表',
  gridLabel: '缩略预览',
  groupLabel: '文件视图',
})
const viewMode = defineModel<FileViewMode>({ required: true })
</script>

<template>
  <div class="file-view-toggle" role="group" :aria-label="groupLabel">
    <button type="button" :title="listLabel" :aria-label="listLabel"
      :aria-pressed="viewMode === 'list'" @click="viewMode = 'list'">
      <ViewListIcon size="16px" aria-hidden="true" />
    </button>
    <button type="button" :title="gridLabel" :aria-label="gridLabel"
      :aria-pressed="viewMode === 'grid'" @click="viewMode = 'grid'">
      <ViewModuleIcon size="16px" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.file-view-toggle {
  display: inline-flex;
  flex: none;
  align-self: center;
  padding: 2px;
  border-radius: var(--wb-radius-md);
  background: var(--wb-surface-secondary);
}

.file-view-toggle button {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--wb-radius-control-sm);
  color: var(--wb-text-secondary);
  background: transparent;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.file-view-toggle button[aria-pressed="true"] {
  color: var(--wb-color-primary);
  background: var(--wb-surface-panel);
  box-shadow: 0 1px 3px rgb(0 0 0 / 8%);
}

.file-view-toggle button:focus-visible {
  outline: 2px solid var(--wb-color-focus-ring);
  outline-offset: -2px;
}

@media (hover: hover) {
  .file-view-toggle button[aria-pressed="false"]:hover {
    color: var(--wb-text-primary);
  }
}
</style>
