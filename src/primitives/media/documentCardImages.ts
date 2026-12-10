const RASTER_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'])
const MAX_CONCURRENT_READS = 4
const MAX_RETAINED_BYTES = 16 * 1024 * 1024
const RETAIN_MS = 30_000

export function isDocumentCardImage(fileType?: string, fileName?: string): boolean {
  const dot = fileName?.lastIndexOf('.') ?? -1
  const suffix = dot >= 0 ? fileName?.slice(dot + 1).toLowerCase() : ''
  if (suffix === 'svg' || suffix === 'svgz') return false
  const extension = fileType?.trim().replace(/^\./, '').toLowerCase()
  return RASTER_EXTENSIONS.has(extension || suffix || '')
}

export type ReadDocumentCardImage = (id: string, signal: AbortSignal) => Promise<Blob>
type Consumer = { publish: (url: string) => void }
type ImageEntry = {
  scope: Map<string, ImageEntry>
  id: string
  consumers: Set<Consumer>
  controller?: AbortController
  image?: { blob: Blob; url: string }
}

const scopes = new WeakMap<AbortSignal, Map<string, ImageEntry>>()
const pending = new Map<ImageEntry, ReadDocumentCardImage>()
const retained = new Map<ImageEntry, { blob: Blob; expires: ReturnType<typeof setTimeout> }>()
let activeReads = 0
let retainedBytes = 0

function takeRetainedBlob(entry: ImageEntry) {
  const value = retained.get(entry)
  if (!value) return
  clearTimeout(value.expires)
  retained.delete(entry)
  retainedBytes -= value.blob.size
  return value.blob
}

function revokeImage(entry: ImageEntry) {
  if (!entry.image) return
  URL.revokeObjectURL(entry.image.url)
  entry.image = undefined
  for (const consumer of entry.consumers) consumer.publish('')
}

function removeEntry(entry: ImageEntry) {
  if (entry.scope.get(entry.id) === entry) entry.scope.delete(entry.id)
  pending.delete(entry)
  takeRetainedBlob(entry)
  entry.controller?.abort()
  revokeImage(entry)
  entry.consumers.clear()
}

function retainBlob(entry: ImageEntry, blob: Blob) {
  if (blob.size > MAX_RETAINED_BYTES) {
    removeEntry(entry)
    return
  }
  for (const oldest of retained.keys()) {
    if (retainedBytes + blob.size <= MAX_RETAINED_BYTES) break
    removeEntry(oldest)
  }
  const expires = setTimeout(() => removeEntry(entry), RETAIN_MS)
  retained.set(entry, { blob, expires })
  retainedBytes += blob.size
}

function publishImage(entry: ImageEntry, blob: Blob) {
  const url = URL.createObjectURL(blob)
  entry.image = { blob, url }
  for (const consumer of entry.consumers) consumer.publish(url)
}

async function readImage(entry: ImageEntry, read: ReadDocumentCardImage, signal: AbortSignal) {
  try {
    const blob = await read(entry.id, signal)
    if (signal.aborted || !blob.size || /^image\/svg\+xml(?:\s*;|$)/.test(blob.type)) return
    publishImage(entry, blob)
  } catch {
    // 读取失败时继续显示文件图标。
  } finally {
    entry.controller = undefined
    if (!signal.aborted && !entry.image) removeEntry(entry)
  }
}

function pump() {
  for (const [entry, read] of pending) {
    if (activeReads >= MAX_CONCURRENT_READS) break
    pending.delete(entry)
    activeReads++
    const controller = new AbortController()
    entry.controller = controller
    // 已取消的读取仍占用名额，直到传输结束。
    void readImage(entry, read, controller.signal).finally(() => {
      activeReads--
      pump()
    })
  }
}

function getScope(signal: AbortSignal) {
  const scope = scopes.get(signal)
  if (scope) return scope
  const entries = new Map<string, ImageEntry>()
  scopes.set(signal, entries)
  signal.addEventListener('abort', () => {
    for (const entry of entries.values()) removeEntry(entry)
    scopes.delete(signal)
  }, { once: true })
  return entries
}

export function retainDocumentCardImage(
  signal: AbortSignal,
  id: string,
  read: ReadDocumentCardImage,
  publish: Consumer['publish'],
) {
  if (signal.aborted) return
  const scope = getScope(signal)
  const existing = scope.get(id)
  const entry: ImageEntry = existing ?? { scope, id, consumers: new Set() }
  const consumer = { publish }
  entry.consumers.add(consumer)

  if (!existing) {
    scope.set(id, entry)
    pending.set(entry, read)
    pump()
  } else if (entry.image) {
    publish(entry.image.url)
  } else {
    const blob = takeRetainedBlob(entry)
    if (blob) publishImage(entry, blob)
  }

  return {
    release() {
      if (!entry.consumers.delete(consumer)) return
      publish('')
      if (entry.consumers.size > 0) return

      const blob = entry.image?.blob
      revokeImage(entry)
      if (blob) retainBlob(entry, blob)
      else removeEntry(entry)
    },
    rejectImage() {
      if (entry.image && entry.consumers.has(consumer)) removeEntry(entry)
    },
  }
}
