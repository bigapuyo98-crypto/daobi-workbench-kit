<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { selectMaterialFiles } from './materialFiles'
import { collectDroppedFiles } from './collectDroppedFiles'
import MaterialUploadList from './MaterialUploadList.vue'
import type { MaterialUploadRow } from './useMaterialUploadQueue'

export interface MaterialUploaderExpose {
  addFiles: (files: File[], maxFiles?: number) => number
  chooseFiles: () => void
  chooseFolder: () => void
}

const props = withDefaults(defineProps<{
  files?: File[]
  accept?: string
  maxFiles?: number
  maxBytes?: number | ((file: File) => number)
  disabled?: boolean
  showList?: boolean
  pendingLabel?: string
  rows?: MaterialUploadRow[]
  removable?: boolean
  scopeKey?: string | number
}>(), { files: () => [], accept: '', disabled: false, showList: true, pendingLabel: '待上传' })
const emit = defineEmits<{ select: [files: File[]]; remove: [id: string | number] }>()
const fileInput = ref<HTMLInputElement>()
const folderInput = ref<HTMLInputElement>()
const message = ref('')
let selectionEpoch = 0
watch(() => [props.scopeKey, props.disabled], () => { selectionEpoch++; message.value = '' }, { flush: 'sync' })
onBeforeUnmount(() => { selectionEpoch++ })
const rows = computed(() => props.rows ?? props.files.map((file, index) => ({
  id: index,
  name: file.webkitRelativePath || file.name,
  status: 'pending' as const,
})))

function addFiles(files: File[], maxFiles = props.maxFiles) {
  if (props.disabled || !files.length) return 0
  const selected = selectMaterialFiles(files, props.files, {
    accept: props.accept,
    maxBytes: props.maxBytes,
    maxFiles: Math.min(props.maxFiles ?? Infinity, maxFiles ?? Infinity),
  })
  message.value = selected.message
  if (selected.files.length) emit('select', selected.files)
  return selected.files.length
}
function choose(input?: HTMLInputElement) {
  if (!input || props.disabled) return
  input.value = ''
  input.click()
}
function chooseFiles() { choose(fileInput.value) }
function chooseFolder() { choose(folderInput.value) }
function changed(event: Event) { addFiles(Array.from((event.target as HTMLInputElement).files ?? [])) }
async function dropped(event: DragEvent) {
  event.preventDefault()
  event.stopPropagation()
  if (props.disabled) return
  const current = selectionEpoch
  const files = await collectDroppedFiles(event)
  if (current === selectionEpoch) addFiles(files)
}
defineExpose<MaterialUploaderExpose>({ addFiles, chooseFiles, chooseFolder })
</script>

<template>
  <div class="material-uploader" @dragover.prevent.stop @drop="dropped">
    <input ref="fileInput" type="file" aria-label="文件" hidden multiple :accept="accept || undefined" :disabled="disabled" @change="changed" />
    <input ref="folderInput" type="file" aria-label="文件夹" hidden multiple webkitdirectory :disabled="disabled" @change="changed" />
    <slot name="trigger" :choose-files="chooseFiles" :choose-folder="chooseFolder">
      <div class="material-uploader__buttons">
        <button type="button" :disabled="disabled" @click="chooseFiles">选择文件</button>
        <button type="button" :disabled="disabled" @click="chooseFolder">选择文件夹</button>
      </div>
    </slot>
    <p v-if="showList" role="status">{{ files.length ? `已选择 ${files.length} 份文件` : '尚未选择文件，可选择文件或文件夹，或拖入文件。' }}</p>
    <p v-if="message" role="status">{{ message }}</p>
    <MaterialUploadList v-if="showList" :items="rows" :pending-label="pendingLabel" :removable="removable" :disabled="disabled" @remove="emit('remove', $event)" />
  </div>
</template>

<style scoped>
.material-uploader { display: grid; gap: var(--wb-space-2); min-width: 0; }
.material-uploader__buttons { display: flex; flex-wrap: wrap; gap: var(--wb-space-2); }
.material-uploader button { padding: var(--wb-space-2) var(--wb-space-3); border: 1px solid var(--wb-border-default); border-radius: var(--wb-radius-md); background: var(--wb-surface-panel); color: var(--wb-text-primary); font: inherit; cursor: pointer; }
.material-uploader button:focus-visible { outline: 2px solid var(--wb-color-primary); outline-offset: 2px; }
.material-uploader button:disabled { cursor: default; opacity: 0.6; }
.material-uploader p { margin: 0; color: var(--wb-text-secondary); font-size: var(--wb-text-xs); overflow-wrap: anywhere; }
</style>
