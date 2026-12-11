import { documentCardPool } from './mediaPool.ts'

const RASTER_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'])

export function isDocumentCardImage(fileType?: string, fileName?: string): boolean {
  const dot = fileName?.lastIndexOf('.') ?? -1
  const suffix = dot >= 0 ? fileName?.slice(dot + 1).toLowerCase() : ''
  if (suffix === 'svg' || suffix === 'svgz') return false
  const extension = fileType?.trim().replace(/^\./, '').toLowerCase()
  return RASTER_EXTENSIONS.has(extension || suffix || '')
}

export type ReadDocumentCardImage = (id: string, signal: AbortSignal) => Promise<Blob>

export function retainDocumentCardImage(
  signal: AbortSignal,
  id: string,
  read: ReadDocumentCardImage,
  publish: (url: string) => void,
) {
  if (signal.aborted) return
  const lease = documentCardPool.retainUrl(signal, id, {
    read: async (key, variant, readSignal) => ({ blob: await read(key, readSignal), variant, cropped: false }),
    onUpdate: value => publish(value?.url ?? ''),
  })
  return {
    release: lease.release,
    rejectImage: lease.reject,
  }
}
