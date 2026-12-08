<script setup lang="ts" generic="T extends MaterialUploadRow">
import type { MaterialUploadRow } from './useMaterialUploadQueue'

withDefaults(defineProps<{
  items: T[]
  pendingLabel?: string
  retryable?: boolean
  removable?: boolean
  disabled?: boolean
  label?: string
}>(), {
  pendingLabel: '待上传',
  retryable: false,
  removable: false,
  disabled: false,
  label: '文件上传结果',
})
defineEmits<{ retry: [id: string | number]; remove: [id: string | number] }>()

function statusLabel(item: MaterialUploadRow, pending: string) {
  if (item.label) return item.label
  const labels = {
    pending,
    uploading: '正在上传…',
    success: '已上传',
    failed: '上传失败',
    processing: '正在解析…',
    ready: '已就绪',
    cancelled: '已取消',
  }
  return item.status === 'failed' ? item.error || labels.failed : labels[item.status]
}
</script>

<template>
  <ul v-if="items.length" class="material-upload-list" :aria-label="label">
    <li v-for="item in items" :key="item.id" :data-status="item.status">
      <span class="material-upload-list__name">{{ item.name }}</span>
      <span :role="item.status === 'failed' ? 'alert' : 'status'">{{ statusLabel(item, pendingLabel) }}</span>
      <progress v-if="item.status === 'uploading' && item.progress !== undefined" max="100" :value="item.progress" :aria-label="`${item.name} 上传进度`" />
      <button v-if="retryable && item.status === 'failed'" type="button" :disabled="disabled" @click="$emit('retry', item.id)">重试</button>
      <button v-if="removable && item.status === 'pending'" type="button" :disabled="disabled" :aria-label="`移除 ${item.name}`" @click="$emit('remove', item.id)">移除</button>
      <slot name="actions" :item="item" />
      <slot name="detail" :item="item" />
    </li>
  </ul>
</template>

<style scoped>
.material-upload-list { display: grid; gap: var(--wb-space-2); max-height: 28vh; overflow: auto; margin: 0; padding: 0; list-style: none; }
.material-upload-list li { display: flex; align-items: center; flex-wrap: wrap; gap: var(--wb-space-2); overflow-wrap: anywhere; }
.material-upload-list__name { flex: 1; min-width: 8ch; }
.material-upload-list [role="alert"] { color: var(--wb-color-danger); }
.material-upload-list progress { width: 80px; accent-color: var(--wb-color-primary); }
.material-upload-list button { border: 1px solid var(--wb-border-default); border-radius: var(--wb-radius-md); background: var(--wb-surface-panel); color: inherit; font: inherit; cursor: pointer; }
</style>
