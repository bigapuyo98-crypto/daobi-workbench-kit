export type TransferStatus = 'queued' | 'uploading' | 'uploaded' | 'failed' | 'duplicate' | 'cancelled'

export interface UploadItem {
  id: string
  batchId: string
  name: string
  relativePath: string
  size: number
  /** 按文件正文折算的已发送字节数。 */
  loaded: number
  transfer: TransferStatus
  error?: string
  knowledgeId?: string
  parseStatus?: string
  parseError?: string
}

export type ItemPhase =
  | 'waiting'
  | 'uploading'
  | 'saving'
  | 'parsing'
  | 'ready'
  | 'failed'
  | 'duplicate'
  | 'cancelled'

export type UploadStage = 'uploading' | 'parsing' | 'done'

function parsePhase(status: string | undefined): ItemPhase {
  switch (status) {
    // 后台优化中的文档已可检索，仍需轮询到完成。
    case 'finalizing':
    case 'completed': return 'ready'
    case 'failed': return 'failed'
    case 'cancelled':
    case 'deleting':
    case 'deleted': return 'cancelled'
    default: return 'parsing'
  }
}

export function itemPhase(item: UploadItem): ItemPhase {
  switch (item.transfer) {
    case 'queued': return 'waiting'
    case 'uploading': return item.size > 0 && item.loaded >= item.size ? 'saving' : 'uploading'
    case 'uploaded': return parsePhase(item.parseStatus)
    default: return item.transfer
  }
}

export function needsParsePolling(item: UploadItem): boolean {
  if (item.transfer !== 'uploaded' || !item.knowledgeId) return false
  return !item.parseStatus || ['pending', 'processing', 'finalizing'].includes(item.parseStatus)
}

export interface UploadSummary {
  total: number
  waiting: number
  /** 包括正文已发完、仍在等待响应的文件。 */
  uploading: number
  parsing: number
  ready: number
  failed: number
  duplicate: number
  cancelled: number
  transferSettled: number
  transferTotal: number
  uploaded: number
  totalBytes: number
  /** 已无需发送的字节，包含失败的传输。 */
  loadedBytes: number
  /** 用于测速，失败的传输不能使速率跳升。 */
  sentBytes: number
  retryable: number
  stage: UploadStage
  bar: { ready: number; active: number; failed: number; duplicate: number }
}

function countTransfer(summary: UploadSummary, item: UploadItem) {
  if (item.transfer === 'cancelled') {
    summary.retryable++
    return
  }
  summary.transferTotal++
  summary.totalBytes += item.size
  if (item.transfer === 'queued') return
  if (item.transfer === 'uploading') {
    const loaded = Math.min(item.loaded, item.size)
    summary.loadedBytes += loaded
    summary.sentBytes += loaded
    return
  }
  summary.transferSettled++
  summary.loadedBytes += item.size
  if (item.transfer === 'failed') summary.retryable++
  else summary.sentBytes += item.size
  if (item.transfer === 'uploaded') summary.uploaded++
}

export function summarizeItems(items: readonly UploadItem[]): UploadSummary {
  const summary: UploadSummary = {
    total: items.length,
    waiting: 0,
    uploading: 0,
    parsing: 0,
    ready: 0,
    failed: 0,
    duplicate: 0,
    cancelled: 0,
    transferSettled: 0,
    transferTotal: 0,
    uploaded: 0,
    totalBytes: 0,
    loadedBytes: 0,
    sentBytes: 0,
    retryable: 0,
    stage: 'done',
    bar: { ready: 0, active: 0, failed: 0, duplicate: 0 },
  }
  let inFlightUnits = 0

  for (const item of items) {
    const phase = itemPhase(item)
    summary[phase === 'saving' ? 'uploading' : phase]++
    if (item.transfer === 'uploading' && item.size > 0) inFlightUnits += Math.min(1, item.loaded / item.size)
    countTransfer(summary, item)
  }

  if (summary.waiting + summary.uploading > 0) summary.stage = 'uploading'
  else if (summary.parsing > 0) summary.stage = 'parsing'

  const denominator = summary.total - summary.cancelled
  if (denominator > 0) {
    summary.bar = {
      ready: summary.ready / denominator,
      active: (summary.parsing + inFlightUnits) / denominator,
      failed: summary.failed / denominator,
      duplicate: summary.duplicate / denominator,
    }
  }
  return summary
}

/** 同键任务串行，跳过冲突项后继续按排队顺序补齐并发空位。 */
export function pickNextToStart<T extends UploadItem>(
  items: readonly T[],
  concurrency: number,
  conflictKey?: (item: T) => string,
): T[] {
  let running = 0
  const busyKeys = new Set<string>()
  for (const item of items) {
    if (item.transfer !== 'uploading') continue
    running++
    if (conflictKey) busyKeys.add(conflictKey(item))
  }
  const picked: T[] = []
  for (const item of items) {
    if (running >= concurrency) break
    if (item.transfer !== 'queued') continue
    const key = conflictKey?.(item)
    if (key !== undefined && busyKeys.has(key)) continue
    if (key !== undefined) busyKeys.add(key)
    picked.push(item)
    running++
  }
  return picked
}

export type UploadOutcome =
  | { kind: 'uploaded'; knowledgeId?: string; parseStatus?: string }
  | { kind: 'duplicate'; knowledgeId?: string; message?: string }
  | { kind: 'failed'; message?: string }

export interface RateSample {
  at: number
  bytes: number
}

export function formatUploadBytes(format: (bytes: number) => string, loaded: number, total?: number): string {
  const bytes = (value: number) => format(value) || '0 B'
  return total === undefined ? bytes(loaded) : bytes(loaded) + ' / ' + bytes(total)
}

/** 样本至少跨过一秒才估算每秒速率，避免首批缓冲事件夸大速度。 */
export function estimateRate(samples: readonly RateSample[], windowMs = 8000): number {
  if (samples.length < 2) return 0
  const newest = samples[samples.length - 1]
  const oldest = samples.find(sample => newest.at - sample.at <= windowMs) ?? newest
  const elapsed = newest.at - oldest.at
  if (elapsed < 1000) return 0
  return Math.max(0, (newest.bytes - oldest.bytes) / (elapsed / 1000))
}

export function estimateRemainingSeconds(remainingBytes: number, bytesPerSecond: number): number | null {
  if (bytesPerSecond <= 0 || remainingBytes <= 0) return null
  return Math.ceil(remainingBytes / bytesPerSecond)
}

/** 秒向上取整到五秒，避免剩余时间每秒跳动。 */
export function splitDuration(seconds: number): { unit: 'seconds' | 'minutes' | 'hours'; value: number } {
  if (seconds <= 55) return { unit: 'seconds', value: Math.max(5, Math.ceil(seconds / 5) * 5) }
  if (seconds < 3600) return { unit: 'minutes', value: Math.ceil(seconds / 60) }
  return { unit: 'hours', value: Math.round(seconds / 360) / 10 }
}
