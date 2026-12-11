import type { MediaUrlLease } from './mediaPool'

export interface LoadedProtectedFile {
  blob: Blob
  blobURL: string
  fileName: string
}

export interface ResourcePreviewDetail {
  file: LoadedProtectedFile
  scope: AbortSignal
  lease?: MediaUrlLease
}

export const RESOURCE_PREVIEW_EVENT = 'weknora:resource-preview'

export function responseFileName(disposition: string | null, source: string): string {
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  let name = disposition?.match(/filename="([^"]+)"|filename=([^;]+)/i)?.slice(1).find(Boolean)
  if (encoded) {
    try {
      name = decodeURIComponent(encoded)
    } catch {
      // 扩展文件名编码异常时沿用普通文件名。
    }
  }
  return (name || source).split(/[\\/]/).pop()?.replace(/[\x00-\x1f\x7f]/g, '').trim() || 'download'
}

export function applyProtectedFile(img: HTMLImageElement, file: LoadedProtectedFile, source: string): HTMLAnchorElement {
  const link = img.ownerDocument.createElement('a')
  link.href = file.blobURL
  link.download = file.fileName
  link.className = 'protected-resource-card'
  link.textContent = img.alt || file.fileName
  link.title = file.fileName
  link.dataset.protectedResource = source
  img.replaceWith(link)
  return link
}

export function isRasterProtectedFile(file: Pick<LoadedProtectedFile, 'blob'>): boolean {
  return file.blob.type.startsWith('image/') && !/^image\/svg\+xml(?:\s*;|$)/i.test(file.blob.type)
}
