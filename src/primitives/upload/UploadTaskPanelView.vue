<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Button, Popconfirm } from 'tdesign-vue-next'
import {
  ArrowUpIcon, CheckCircleIcon, CheckIcon, ChevronDownIcon, ChevronUpIcon,
  CloseIcon, ErrorIcon, FileSearchIcon, InfoCircleIcon, RefreshIcon,
} from 'tdesign-icons-vue-next'
import ProgressRing from './ProgressRing.vue'
import UploadTaskRowView, { type UploadTaskRowLabels } from './UploadTaskRowView.vue'
import {
  estimateRate, estimateRemainingSeconds, formatUploadBytes, itemPhase, splitDuration,
  type RateSample, type UploadItem, type UploadSummary,
} from './uploadProgress'

export interface UploadTaskPanelLabels extends UploadTaskRowLabels {
  panelLabel: string
  destination: string
  titleUploading: (done: number, total: number) => string
  titleParsing: (done: number, total: number) => string
  titleDone: string
  titleDoneWithIssues: (ok: number, bad: number) => string
  titleCancelled: string
  remaining: (unit: ReturnType<typeof splitDuration>['unit'], value: number) => string
  hintUploading: string
  hintParsing: string
  legend: Record<'ready' | 'active' | 'waiting' | 'failed' | 'duplicate', string>
  filterAll: string
  filterIssues: string
  collapse: string
  expand: string
  close: string
  closeConfirm: (count: number) => string
  closeConfirmOk: string
  closeConfirmKeep: string
  cancelAll: string
  retryFailed: (count: number) => string
}

const props = defineProps<{
  items: readonly UploadItem[]
  batches: readonly { id: string; label: string }[]
  summary: UploadSummary
  visible: boolean
  collapsed: boolean
  labels: UploadTaskPanelLabels
  formatFileSize: (bytes: number) => string
  getFileIcon: (name: string) => string
}>()
const emit = defineEmits<{
  cancel: [id: string]
  retry: [id: string]
  open: [item: UploadItem]
  toggleCollapsed: []
  cancelAll: []
  retryFailed: []
  dismiss: []
}>()

const hovering = ref(false)
const filter = ref<'all' | 'issues'>('all')
const shown = computed(() => props.visible && props.items.length > 0)
const isUploading = computed(() => shown.value && props.summary.stage === 'uploading')
const issueCount = computed(() => props.summary.failed + props.summary.duplicate + props.summary.cancelled)

watch(shown, visible => {
  // 鼠标停留时关闭面板不会触发 mouseleave。
  if (!visible) hovering.value = false
})
watch(issueCount, count => {
  if (count === 0) filter.value = 'all'
})

const rate = ref(0)
function preventLeave(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = ''
}

onMounted(() => {
  watch(isUploading, (active, _, onCleanup) => {
    if (!active) return
    const samples: RateSample[] = []
    const sample = () => {
      const bytes = props.summary.sentBytes
      const last = samples.at(-1)
      // 取消、重试或失败可能使已发字节数回退，此时重新测速。
      if (last && bytes < last.bytes) samples.length = 0
      samples.push({ at: Date.now(), bytes })
      if (samples.length > 20) samples.shift()
      rate.value = estimateRate(samples)
    }
    sample()
    const timer = setInterval(sample, 1000)
    window.addEventListener('beforeunload', preventLeave)
    onCleanup(() => {
      window.removeEventListener('beforeunload', preventLeave)
      clearInterval(timer)
      rate.value = 0
    })
  }, { immediate: true })
})

const header = computed(() => {
  const { summary: s, labels } = props
  if (s.stage === 'uploading') {
    return {
      tone: 'brand', icon: ArrowUpIcon, ring: s.totalBytes > 0 ? s.loadedBytes / s.totalBytes : 0,
      title: labels.titleUploading(s.transferSettled, s.transferTotal),
      hint: { icon: InfoCircleIcon, text: labels.hintUploading },
    }
  }
  if (s.stage === 'parsing') {
    const done = s.uploaded - s.parsing
    return {
      tone: 'brand', icon: FileSearchIcon, ring: s.uploaded > 0 ? done / s.uploaded : 0,
      title: labels.titleParsing(done, s.uploaded),
      hint: { icon: CheckCircleIcon, text: labels.hintParsing },
    }
  }
  if (s.ready === 0 && s.failed + s.duplicate === 0) {
    return { tone: 'neutral', icon: CloseIcon, title: labels.titleCancelled }
  }
  if (issueCount.value > 0) {
    return { tone: 'warning', icon: ErrorIcon, title: labels.titleDoneWithIssues(s.ready, issueCount.value) }
  }
  return { tone: 'success', icon: CheckIcon, title: labels.titleDone }
})

const subline = computed(() => {
  const { summary: s, labels } = props
  if (!isUploading.value) return labels.destination
  const transferred = formatUploadBytes(props.formatFileSize, s.loadedBytes, s.totalBytes)
  const seconds = estimateRemainingSeconds(s.totalBytes - s.loadedBytes, rate.value)
  if (seconds === null) return transferred
  const { unit, value } = splitDuration(seconds)
  return transferred + ' · ' + labels.remaining(unit, value)
})

const percent = (fraction: number) => (fraction * 100).toFixed(2) + '%'
const overallPercent = computed(() => {
  const { bar } = props.summary
  return Math.round((bar.ready + bar.failed + bar.duplicate) * 100)
})

const legend = computed(() => {
  const s = props.summary
  const keys = ['ready', 'active', 'waiting', 'failed', 'duplicate'] as const
  return keys.map(key => ({
    key, label: props.labels.legend[key], count: key === 'active' ? s.uploading + s.parsing : s[key],
  })).filter(entry => entry.count > 0)
})

const groups = computed(() => {
  const byBatch = new Map<string, UploadItem[]>()
  for (const item of props.items) {
    if (filter.value === 'issues' && !['failed', 'duplicate', 'cancelled'].includes(itemPhase(item))) continue
    const group = byBatch.get(item.batchId)
    if (group) group.push(item)
    else byBatch.set(item.batchId, [item])
  }
  return props.batches.flatMap(({ id, label }) => {
    const items = byBatch.get(id)
    return items ? [{ id, label, items }] : []
  })
})

const finishedCleanly = computed(() => shown.value && props.summary.stage === 'done'
  && props.summary.ready > 0 && issueCount.value === 0)
watch([finishedCleanly, hovering], ([clean, hover], _, onCleanup) => {
  if (!clean || hover) return
  const timer = setTimeout(() => emit('dismiss'), 6000)
  onCleanup(() => clearTimeout(timer))
})
</script>

<template>
  <Transition name="upload-tasks-panel">
    <section
      v-if="shown"
      class="upload-tasks-panel"
      role="region"
      :aria-label="labels.panelLabel"
      @mouseenter="hovering = true"
      @mouseleave="hovering = false"
    >
      <header class="panel-header">
        <span class="panel-badge" :class="`is-${header.tone}`" aria-hidden="true">
          <ProgressRing v-if="header.ring !== undefined" class="panel-badge-ring" :value="header.ring" :size="36" :stroke="2.5" />
          <component :is="header.icon" />
        </span>
        <div class="panel-heading">
          <div class="panel-title" aria-live="polite">{{ header.title }}</div>
          <div class="panel-subtitle" :title="subline">{{ subline }}</div>
        </div>
        <div class="panel-header-actions">
          <Button
            variant="text"
            shape="square"
            size="small"
            :aria-label="collapsed ? labels.expand : labels.collapse"
            :aria-expanded="!collapsed"
            @click="emit('toggleCollapsed')"
          >
            <template #icon><component :is="collapsed ? ChevronUpIcon : ChevronDownIcon" /></template>
          </Button>
          <Popconfirm
            v-if="isUploading"
            theme="warning"
            :popup-props="{ attach: 'body' }"
            placement="top-right"
            :content="labels.closeConfirm(summary.waiting + summary.uploading)"
            :confirm-btn="{ content: labels.closeConfirmOk, theme: 'danger' }"
            :cancel-btn="{ content: labels.closeConfirmKeep }"
            @confirm="emit('dismiss')"
          >
            <Button variant="text" shape="square" size="small" :aria-label="labels.close">
              <template #icon><CloseIcon /></template>
            </Button>
          </Popconfirm>
          <Button
            v-else
            variant="text"
            shape="square"
            size="small"
            :aria-label="labels.close"
            @click="emit('dismiss')"
          >
            <template #icon><CloseIcon /></template>
          </Button>
        </div>
      </header>

      <div class="panel-progress">
        <div
          class="panel-bar"
          role="progressbar"
          :aria-label="labels.panelLabel"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="overallPercent"
        >
          <span class="bar-segment is-ready" :style="{ width: percent(summary.bar.ready) }" />
          <span class="bar-segment is-active" :style="{ width: percent(summary.bar.active) }" />
          <span class="bar-segment is-failed" :style="{ width: percent(summary.bar.failed) }" />
          <span class="bar-segment is-duplicate" :style="{ width: percent(summary.bar.duplicate) }" />
        </div>
        <ul v-if="!collapsed && legend.length > 0" class="panel-legend">
          <li v-for="entry in legend" :key="entry.key" :class="`is-${entry.key}`">
            <i aria-hidden="true" />{{ entry.label }}<b>{{ entry.count }}</b>
          </li>
        </ul>
      </div>

      <div v-if="!collapsed" class="panel-body">
        <p v-if="header.hint" class="panel-hint" :class="`is-${summary.stage}`">
          <component :is="header.hint.icon" />
          <span>{{ header.hint.text }}</span>
        </p>

        <div v-if="issueCount > 0 && items.length > 1" class="panel-filter" role="tablist" :aria-label="labels.panelLabel">
          <button
            type="button"
            role="tab"
            :aria-selected="filter === 'all'"
            :class="{ 'is-active': filter === 'all' }"
            @click="filter = 'all'"
          >
            {{ labels.filterAll }}<span>{{ items.length }}</span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="filter === 'issues'"
            :class="{ 'is-active': filter === 'issues' }"
            @click="filter = 'issues'"
          >
            {{ labels.filterIssues }}<span class="is-issue">{{ issueCount }}</span>
          </button>
        </div>

        <div class="panel-list">
          <template v-for="group in groups" :key="group.id">
            <div v-if="batches.length > 1" class="panel-group" :title="group.label">
              <span>{{ group.label }}</span>
              <span class="panel-group-count">{{ group.items.length }}</span>
            </div>
            <UploadTaskRowView
              v-for="item in group.items"
              :key="item.id"
              :item="item"
              :labels="labels"
              :format-file-size="formatFileSize"
              :get-file-icon="getFileIcon"
              @cancel="emit('cancel', $event)"
              @retry="emit('retry', $event)"
              @open="emit('open', $event)"
            />
          </template>
        </div>

        <footer v-if="isUploading || summary.retryable > 0" class="panel-footer">
          <Button v-if="isUploading" variant="text" size="small" @click="emit('cancelAll')">
            {{ labels.cancelAll }}
          </Button>
          <Button
            v-if="summary.retryable > 0"
            class="panel-footer-retry"
            theme="primary"
            variant="text"
            size="small"
            @click="emit('retryFailed')"
          >
            <template #icon><RefreshIcon /></template>
            {{ labels.retryFailed(summary.retryable) }}
          </Button>
        </footer>
      </div>
    </section>
  </Transition>
</template>

<style scoped>
.upload-tasks-panel {
  position: fixed;
  box-sizing: border-box;
  right: calc(var(--wb-space-3) * 2);
  bottom: calc(var(--wb-space-3) * 2);
  z-index: 1000;
  display: flex;
  flex-direction: column;
  width: 380px;
  max-width: calc(100vw - var(--wb-space-4) * 2);
  max-height: calc(100vh - var(--wb-space-5) * 4);
  overflow: hidden;
  border: 1px solid var(--wb-border-default);
  border-radius: var(--wb-radius-modal);
  background: var(--wb-surface-panel);
  box-shadow: var(--wb-shadow-modal);
  font-family: var(--wb-font-family);
}

@media (max-width: 640px) {
  .upload-tasks-panel {
    right: var(--wb-space-4);
    bottom: var(--wb-space-4);
  }
}

.upload-tasks-panel-enter-active,
.upload-tasks-panel-leave-active { transition: opacity var(--wb-motion-slow) ease, transform var(--wb-motion-slow) ease; }

.upload-tasks-panel-enter-from,
.upload-tasks-panel-leave-to {
  opacity: 0;
  transform: translateY(12px);
}

.panel-header {
  display: flex;
  align-items: center;
  gap: var(--wb-space-3);
  padding: var(--wb-space-4) var(--wb-space-3) 0 var(--wb-space-4);
}

.panel-badge {
  position: relative;
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  font-size: var(--wb-text-lg);
}

.panel-badge.is-brand,
.panel-badge.is-success {
  background: color-mix(in srgb, var(--wb-color-primary) 10%, transparent);
  color: var(--wb-color-primary);
}

.panel-badge.is-warning {
  background: color-mix(in srgb, var(--wb-upload-warning, var(--wb-text-secondary)) 12%, transparent);
  color: var(--wb-upload-warning, var(--wb-text-secondary));
}

.panel-badge.is-neutral {
  background: var(--wb-surface-secondary);
  color: var(--wb-text-muted);
}

.panel-badge-ring {
  position: absolute;
  inset: 0;
}

.panel-heading {
  flex: 1;
  min-width: 0;
}

.panel-title {
  color: var(--wb-text-primary);
  font-size: var(--wb-text-md);
  font-variant-numeric: tabular-nums;
  font-weight: var(--wb-weight-title);
  line-height: 22px;
}

.panel-subtitle {
  overflow: hidden;
  color: var(--wb-text-secondary);
  font-size: var(--wb-text-xs);
  font-variant-numeric: tabular-nums;
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel-header-actions {
  display: flex;
  flex-shrink: 0;
  align-self: flex-start;
  gap: 2px;
  color: var(--wb-text-secondary);
}

.panel-progress { padding: var(--wb-space-3) var(--wb-space-4); }

.panel-bar {
  display: flex;
  height: 6px;
  overflow: hidden;
  border-radius: var(--wb-radius-round);
  background: var(--wb-border-default);
}

.bar-segment {
  height: 100%;
  transition: width var(--wb-motion-slow) ease;
}

.bar-segment.is-ready { background: var(--wb-color-primary); }

.bar-segment.is-active {
  background-color: color-mix(in srgb, var(--wb-color-primary) 32%, transparent);
  background-image: linear-gradient(
    90deg,
    transparent 0%,
    color-mix(in srgb, var(--wb-color-primary) 38%, transparent) 50%,
    transparent 100%
  );
  background-size: 200% 100%;
  animation: bar-sheen 1.6s linear infinite;
}

.bar-segment.is-failed { background: var(--wb-color-danger); }

.bar-segment.is-duplicate { background: var(--wb-upload-warning, var(--wb-text-secondary)); }

@keyframes bar-sheen {
  from {
    background-position: 100% 0;
  }

  to {
    background-position: -100% 0;
  }
}

.panel-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px var(--wb-space-3);
  margin: var(--wb-space-2) 0 0;
  padding: 0;
  list-style: none;
  color: var(--wb-text-secondary);
  font-size: var(--wb-text-xs);
  line-height: 18px;
}

.panel-legend li {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.panel-legend i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.panel-legend b {
  color: var(--wb-text-primary);
  font-variant-numeric: tabular-nums;
  font-weight: var(--wb-weight-title);
}

.panel-legend .is-ready i { background: var(--wb-color-primary); }

.panel-legend .is-active i { background: color-mix(in srgb, var(--wb-color-primary) 45%, transparent); }

.panel-legend .is-waiting i { background: var(--wb-text-muted); }

.panel-legend .is-failed i { background: var(--wb-color-danger); }

.panel-legend .is-duplicate i { background: var(--wb-upload-warning, var(--wb-text-secondary)); }

.panel-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-top: 1px solid var(--wb-border-default);
}

.panel-hint {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: var(--wb-space-3) var(--wb-space-4) 0;
  padding: var(--wb-space-2) var(--wb-space-3);
  border-radius: var(--wb-radius-md);
  background: var(--wb-surface-secondary);
  color: var(--wb-text-secondary);
  font-size: var(--wb-text-xs);
  line-height: 18px;
}

.panel-hint .t-icon {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--wb-text-muted);
  font-size: var(--wb-text-md);
}

.panel-hint.is-parsing { background: color-mix(in srgb, var(--wb-color-primary) 8%, transparent); }

.panel-hint.is-parsing .t-icon { color: var(--wb-color-primary); }

.panel-filter {
  display: inline-flex;
  align-self: flex-start;
  gap: 2px;
  margin: var(--wb-space-3) var(--wb-space-4) 0;
  padding: 2px;
  border-radius: var(--wb-radius-md);
  background: var(--wb-surface-secondary);
}

.panel-filter button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px var(--wb-space-3);
  border: 0;
  border-radius: var(--wb-radius-control-sm);
  background: transparent;
  color: var(--wb-text-secondary);
  -webkit-tap-highlight-color: transparent;
  font: inherit;
  font-size: var(--wb-text-xs);
  line-height: 20px;
  cursor: pointer;
  transition: background-color var(--wb-motion-fast) ease, color var(--wb-motion-fast) ease;
}

@media (hover: hover) {
  .panel-filter button:hover { color: var(--wb-text-primary); }
}

.panel-filter button.is-active {
  background: var(--wb-surface-panel);
  color: var(--wb-text-primary);
  box-shadow: var(--wb-shadow-card);
}

.panel-filter button:focus-visible {
  outline: 2px solid var(--wb-color-primary);
  outline-offset: 1px;
}

.panel-filter span {
  color: var(--wb-text-muted);
  font-variant-numeric: tabular-nums;
}

.panel-filter span.is-issue { color: var(--wb-color-danger); }

.panel-list {
  flex: 1;
  min-height: 0;
  max-height: 300px;
  padding: var(--wb-space-2);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.panel-group {
  display: flex;
  align-items: center;
  gap: var(--wb-space-2);
  padding: var(--wb-space-2) var(--wb-space-2) 4px;
  color: var(--wb-text-muted);
  font-size: var(--wb-text-xs);
  font-weight: var(--wb-weight-card);
}

.panel-group span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel-group-count {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.panel-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--wb-space-2) var(--wb-space-3);
  border-top: 1px solid var(--wb-border-default);
}

.panel-footer-retry { margin-left: auto; }

@media (prefers-reduced-motion: reduce) {
  .bar-segment.is-active { animation: none; }

  .upload-tasks-panel-enter-active,
  .upload-tasks-panel-leave-active,
  .panel-filter button,
  .bar-segment { transition: none; }
}
</style>
