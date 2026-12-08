import { computed, onScopeDispose, ref } from 'vue'
import { materialFileKey } from './materialFiles'

export type MaterialUploadStatus = 'pending' | 'uploading' | 'success' | 'failed' | 'processing' | 'ready' | 'cancelled'
export interface MaterialUploadRow {
  id: string | number
  name: string
  status: MaterialUploadStatus
  progress?: number
  error?: string
  label?: string
}
export interface MaterialUploadItem extends MaterialUploadRow { file: File; path: string }
export type MaterialTransport = (file: File, context: { signal: AbortSignal; onProgress: (percent: number) => void }) => Promise<unknown>

export function useMaterialUploadQueue(options: { validate?: (file: File) => string; error?: (reason: unknown, file: File) => string } = {}) {
  const items = ref<MaterialUploadItem[]>([])
  const busy = ref(false)
  const started = ref(false)
  const completed = ref(false)
  const files = computed(() => items.value.map(item => item.file))
  const counts = computed(() => ({
    success: items.value.filter(item => item.status === 'success').length,
    failed: items.value.filter(item => item.status === 'failed').length,
  }))
  const allUploaded = computed(() => items.value.length > 0 && counts.value.success === items.value.length)
  let epoch = 0
  let controller: AbortController | undefined
  let transport: MaterialTransport | undefined

  function reset() {
    epoch++
    controller?.abort()
    items.value = []
    busy.value = started.value = completed.value = false
    transport = undefined
  }

  function add(selected: File[]) {
    if (busy.value || started.value) return
    const keys = new Set(files.value.map(materialFileKey))
    for (const file of selected) {
      const id = materialFileKey(file)
      if (keys.has(id)) continue
      keys.add(id)
      const path = file.webkitRelativePath || file.name
      items.value.push({ id, file, path, name: path, status: 'pending', error: '' })
    }
  }

  function errorMessage(reason: unknown, file: File) {
    if (options.error) return options.error(reason, file)
    return reason instanceof Error ? reason.message : '文件上传失败，请重试'
  }

  function remove(id: string | number) {
    if (busy.value || started.value) return
    items.value = items.value.filter(item => item.id !== id)
  }

  async function uploadOne(item: MaterialUploadItem, current: number, signal: AbortSignal) {
    const invalid = options.validate?.(item.file)
    item.error = invalid || ''
    if (invalid) { item.status = 'failed'; return }
    item.status = 'uploading'
    item.progress = 0
    try {
      await transport!(item.file, {
        signal,
        onProgress: percent => {
          if (current === epoch) item.progress = Math.min(100, Math.max(0, percent))
        },
      })
      if (current !== epoch) return
      item.status = 'success'
      item.progress = 100
    } catch (reason) {
      if (current !== epoch) return
      item.status = 'failed'
      item.error = errorMessage(reason, item.file)
    }
  }

  async function run(send: MaterialTransport) {
    if (busy.value || !items.value.length) return
    transport ??= send
    const current = epoch
    controller = new AbortController()
    busy.value = started.value = true
    completed.value = false
    for (const item of items.value) {
      if (current !== epoch) return
      if (item.status !== 'success') await uploadOne(item, current, controller.signal)
    }
    if (current !== epoch) return
    busy.value = false
    completed.value = true
  }

  onScopeDispose(reset)
  return { items, files, counts, busy, started, completed, allUploaded, add, remove, reset, run }
}
