export interface PdfPageBox {
  page: number
  top: number
  bottom: number
}

export const TOP_GAP = 16

export type PdfReading =
  | { kind: 'page'; page: number; fraction: number }
  | { kind: 'gap'; page: number; offsetPx: number }

export function locatePdfReading(box: PdfPageBox, visibleTop: number): PdfReading {
  const offsetPx = visibleTop + TOP_GAP - box.top
  if (offsetPx < 0) return { kind: 'gap', page: box.page, offsetPx }
  return { kind: 'page', page: box.page, fraction: Math.min(1, offsetPx / (box.bottom - box.top)) }
}

export function projectPdfReading(reading: PdfReading, pageDocTop: number, pageHeight: number, occlusion: number): number {
  if (reading.kind === 'gap') return Math.max(0, Math.round(pageDocTop + reading.offsetPx - occlusion - TOP_GAP))
  return computePdfTargetScrollTop(pageDocTop, reading.fraction, pageHeight, occlusion)
}

export function pickPdfCurrentPage(
  boxes: readonly PdfPageBox[],
  visibleTop: number,
  visibleBottom: number,
): number {
  const visible = boxes.filter(b => b.bottom > visibleTop && b.top < visibleBottom)
  if (visible.length === 0) return 1
  const readingLine = visibleTop + TOP_GAP
  const hit = visible.find(b => b.bottom > readingLine)
  return hit ? hit.page : visible[visible.length - 1].page
}

export function computePdfVisibleWindow(
  visiblePages: readonly number[],
  totalPages: number,
): number[] {
  const valid = visiblePages.filter(p => p >= 1 && p <= totalPages)
  const start = valid.length > 0 ? Math.max(1, Math.min(...valid) - 1) : 1
  const end = valid.length > 0 ? Math.min(totalPages, Math.max(...valid) + 1) : Math.min(totalPages, 2)
  const result: number[] = []
  for (let p = start; p <= end; p++) result.push(p)
  return result
}

export function computePdfBottomSpacer(visibleHeight: number, lastPageHeight: number): number {
  if (!Number.isFinite(visibleHeight) || !Number.isFinite(lastPageHeight)) return TOP_GAP
  return Math.max(TOP_GAP, Math.ceil(visibleHeight - lastPageHeight - TOP_GAP))
}

export function computePdfTargetScrollTop(
  pageDocTop: number,
  fraction: number,
  pageHeight: number,
  occlusion: number,
): number {
  const clampedFraction = Math.min(1, Math.max(0, fraction))
  return Math.max(0, Math.round(pageDocTop + clampedFraction * pageHeight - occlusion - TOP_GAP))
}
