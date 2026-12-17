<script setup lang="ts">
import { computed } from 'vue'
import {
  CheckCircleFilledIcon, ChevronRightIcon, CloseIcon, CodeIcon, ErrorCircleFilledIcon,
  FileExcelIcon, FileIcon, FilePdfIcon, FilePowerpointIcon, FileWordIcon, ImageIcon,
  InfoCircleFilledIcon, LoadingIcon, MinusCircleIcon, RefreshIcon, SoundIcon, TimeIcon, VideoIcon,
} from 'tdesign-icons-vue-next'
import ProgressRing from './ProgressRing.vue'
import { formatUploadBytes, itemPhase, type UploadItem } from './uploadProgress'

export interface UploadTaskRowLabels {
  phaseWaiting: string
  phaseSaving: string
  phasePending: string
  phaseParsing: string
  phaseFinalizing: string
  phaseReady: string
  phaseUploadFailed: string
  phaseParseFailed: string
  phaseDuplicate: string
  phaseCancelled: string
  phaseDeleted: string
  cancel: string
  retry: string
  open: string
}

const props = defineProps<{
  item: UploadItem
  labels: UploadTaskRowLabels
  formatFileSize: (bytes: number) => string
  getFileIcon: (name: string) => string
}>()
const emit = defineEmits<{
  cancel: [id: string]
  retry: [id: string]
  open: [item: UploadItem]
}>()

const phase = computed(() => itemPhase(props.item))
const folder = computed(() => props.item.relativePath.split('/').slice(0, -1).join('/'))
const ratio = computed(() => props.item.size > 0 ? props.item.loaded / props.item.size : 0)
const actionIcons = { cancel: CloseIcon, retry: RefreshIcon, open: ChevronRightIcon }
const fileIcons: Record<string, typeof FileIcon> = {
  'file-pdf': FilePdfIcon, 'file-word': FileWordIcon, 'file-excel': FileExcelIcon,
  'file-powerpoint': FilePowerpointIcon, code: CodeIcon, image: ImageIcon, sound: SoundIcon, video: VideoIcon,
}
const action = computed(() => {
  const { item } = props
  if (phase.value === 'waiting' || phase.value === 'uploading') return 'cancel'
  if (phase.value === 'saving') return null
  if (item.transfer === 'failed' || item.transfer === 'cancelled') return 'retry'
  if (phase.value === 'cancelled' && item.parseStatus === 'deleted') return null
  return item.knowledgeId ? 'open' : null
})

const reason = computed(() => {
  if (phase.value !== 'failed') return ''
  return props.item.transfer === 'failed' ? props.item.error : props.item.parseError
})

const meta = computed(() => {
  const { item, labels, formatFileSize } = props
  switch (phase.value) {
    case 'waiting': return labels.phaseWaiting + ' · ' + formatUploadBytes(formatFileSize, item.size)
    case 'uploading': return formatUploadBytes(formatFileSize, item.loaded, item.size)
    case 'saving': return labels.phaseSaving
    case 'parsing': return item.parseStatus === 'processing' ? labels.phaseParsing : labels.phasePending
    case 'ready': return item.parseStatus === 'finalizing' ? labels.phaseFinalizing : labels.phaseReady
    case 'failed': {
      const label = item.transfer === 'failed' ? labels.phaseUploadFailed : labels.phaseParseFailed
      return reason.value ? label + ' · ' + reason.value : label
    }
    case 'duplicate': return labels.phaseDuplicate
    case 'cancelled': return item.parseStatus === 'deleted' ? labels.phaseDeleted : labels.phaseCancelled
  }
})

const runAction = () => {
  if (action.value === 'cancel') emit('cancel', props.item.id)
  else if (action.value === 'retry') emit('retry', props.item.id)
  else if (action.value === 'open') emit('open', props.item)
}
</script>

<template>
  <div
    class="upload-task-row"
    :class="[`is-${phase}`, { 'is-openable': action === 'open' }]"
    @click="action === 'open' && emit('open', item)"
  >
    <span class="row-file-icon" aria-hidden="true">
      <component :is="fileIcons[getFileIcon(item.name)] ?? FileIcon" />
    </span>
    <span class="row-main">
      <span class="row-name" :title="item.relativePath || item.name">
        <span class="row-name-text">{{ item.name }}</span>
        <span v-if="folder" class="row-name-folder">{{ folder }}</span>
      </span>
      <span class="row-meta" :title="reason || undefined">{{ meta }}</span>
    </span>
    <span class="row-end">
      <span class="row-status" :class="{ 'has-action': !!action }" aria-hidden="true">
        <ProgressRing v-if="phase === 'uploading'" :value="ratio" :size="20" :stroke="2.5" />
        <TimeIcon v-else-if="phase === 'waiting'" />
        <LoadingIcon v-else-if="phase === 'saving' || phase === 'parsing'" class="row-spin" />
        <CheckCircleFilledIcon v-else-if="phase === 'ready'" />
        <ErrorCircleFilledIcon v-else-if="phase === 'failed'" />
        <InfoCircleFilledIcon v-else-if="phase === 'duplicate'" />
        <MinusCircleIcon v-else />
      </span>
      <button
        v-if="action"
        type="button"
        class="row-action"
        :aria-label="labels[action]"
        :title="labels[action]"
        @click.stop="runAction"
      >
        <component :is="actionIcons[action]" />
      </button>
    </span>
  </div>
</template>

<style scoped>
.upload-task-row {
  display: flex;
  align-items: center;
  gap: var(--wb-space-3);
  padding: var(--wb-space-2);
  border-radius: var(--wb-radius-md);
  transition: background-color var(--wb-motion-fast) ease;
  -webkit-tap-highlight-color: transparent;
}

.upload-task-row.is-openable { cursor: pointer; }

.row-file-icon {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: var(--wb-radius-control-sm);
  background: var(--wb-surface-secondary);
  color: var(--wb-text-secondary);
  font-size: 18px;
}

.row-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.row-name-text,
.row-name-folder,
.row-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-name {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  color: var(--wb-text-primary);
  font-size: var(--wb-text-sm);
  line-height: 20px;
}

.row-name-text { min-width: 0; }

.row-name-folder {
  flex: 0 100 auto;
  min-width: 0;
  color: var(--wb-text-muted);
  font-size: var(--wb-text-xs);
}

.row-meta {
  color: var(--wb-text-muted);
  font-size: var(--wb-text-xs);
  font-variant-numeric: tabular-nums;
  line-height: 18px;
}

.row-end,
.row-status,
.row-action {
  display: grid;
  place-items: center;
  font-size: var(--wb-text-lg);
}

.row-end {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
}

.row-end > * { grid-area: 1 / 1; }
.row-status { color: var(--wb-text-muted); }
:is(.is-uploading, .is-saving, .is-parsing, .is-ready) .row-status { color: var(--wb-color-primary); }
.is-failed :is(.row-meta, .row-status) { color: var(--wb-color-danger); }
.is-duplicate :is(.row-meta, .row-status) { color: var(--wb-upload-warning, var(--wb-text-secondary)); }

.row-spin { animation: upload-spin 0.8s linear infinite; }
@keyframes upload-spin { to { transform: rotate(360deg); } }

.row-action {
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: var(--wb-radius-control-sm);
  background: transparent;
  color: var(--wb-text-secondary);
  cursor: pointer;
  transition: opacity var(--wb-motion-fast) ease, background-color var(--wb-motion-fast) ease;
}

.row-action:focus-visible {
  outline: 2px solid var(--wb-color-primary);
  outline-offset: -2px;
}

.upload-task-row:focus-within { background: var(--wb-surface-panel-hover); }
.row-status.has-action { opacity: 0; }

/* 触屏直接显示操作，有悬停能力时才与状态图标互换。 */
@media (hover: hover) {
  .upload-task-row:hover { background: var(--wb-surface-panel-hover); }
  .row-action:hover { background: var(--wb-border-default); color: var(--wb-text-primary); }
  .upload-task-row:not(:hover, :focus-within) .row-status.has-action { opacity: 1; }
  .upload-task-row:not(:hover, :focus-within) .row-action { opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .row-spin { animation: none; }
  .upload-task-row, .row-action { transition: none; }
}
</style>
