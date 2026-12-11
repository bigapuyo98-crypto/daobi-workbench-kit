export type MediaVariant = 'thumb' | 'preview' | 'original'
export type MediaPriority = 'normal' | 'high'
export type MediaFailurePolicy = 'none' | 'transient-503' | 'streaming-cooldown'

export interface LoadedMediaResource {
  blob: Blob
  variant: MediaVariant
  cropped: boolean
  fileName?: string
}

export type ReadMediaResource = (key: string, variant: MediaVariant, signal: AbortSignal) => Promise<LoadedMediaResource>

export interface ActiveMediaUrl {
  url: string
  resource: LoadedMediaResource
}

export interface MediaUrlLease {
  release(): void
  reject(): void
}

interface MediaReadOptions {
  variant?: MediaVariant
  priority?: MediaPriority
  failurePolicy?: MediaFailurePolicy
  read: ReadMediaResource
}

export interface LoadMediaBlobOptions extends MediaReadOptions {
  signal?: AbortSignal
}

export interface RetainMediaUrlOptions extends MediaReadOptions {
  allowSvg?: boolean
  onUpdate: (value: ActiveMediaUrl | undefined) => void
  onMissing?: () => void
  onError?: (error: unknown) => void
}

export interface ProtectedMediaPoolConfig {
  normalConcurrent?: number
  highPriorityReserve?: number
  thumbIdleMaxEntries?: number
  thumbIdleMaxBytes?: number
  fullIdleMaxEntries?: number
  fullIdleMaxBytes?: number
  maxEntryBytes?: number
  idleTtlMs?: number
  failurePolicy?: MediaFailurePolicy
}

export interface ProtectedMediaPool {
  peekActiveUrl(scope: AbortSignal, key: string, variant?: MediaVariant): ActiveMediaUrl | undefined
  peekBlob(scope: AbortSignal, key: string, variant?: MediaVariant): LoadedMediaResource | undefined
  loadBlob(scope: AbortSignal, key: string, options: LoadMediaBlobOptions): Promise<LoadedMediaResource>
  retainUrl(scope: AbortSignal, key: string, options: RetainMediaUrlOptions): MediaUrlLease
  retainActiveUrl(scope: AbortSignal, blobUrl: string, onRevoke: () => void): MediaUrlLease | undefined
  invalidateFailures(scope: AbortSignal): void
  evict(scope: AbortSignal, key: string): void
  disposeAll(scope?: AbortSignal): void
}

type Scope = {
  signal: AbortSignal
  keys: Map<string, MediaKey>
  activeUrls: Map<string, ActiveUrl>
  retryGeneration: number
  onAbort: () => void
}

type MediaKey = {
  scope: Scope
  key: string
  active: Map<MediaVariant, ActiveUrl>
  idle: Map<MediaVariant, IdleBlob>
  pending: Map<MediaVariant, ReadJob>
  failures: Map<MediaVariant, CachedFailure>
  publishing: number
}

type IdleBlob = { owner: MediaKey; resource: LoadedMediaResource; expires: ReturnType<typeof setTimeout> }
type IdleBudget = { entries: Set<IdleBlob>; bytes: number; maxEntries: number; maxBytes: number }
type ActiveUrl = ActiveMediaUrl & { owner: MediaKey; consumers: Set<() => void> }

type ReadFailure = { kind: 'missing' | 'failed' | 'aborted'; error: unknown }
type CachedFailure = { result: ReadFailure; until: number }
type ReadResult = { kind: 'loaded'; resource: LoadedMediaResource } | ReadFailure
type FailedReadTransition = { retryMs: number } | ReadFailure
type HttpFailure = { name?: string; status?: number; $httpStatus?: number; headers?: Headers; retryAfter?: string | number }

type Subscription = {
  allowSvg: boolean
  finish: (result: ReadResult) => void
  job?: ReadJob
  closed?: boolean
}

type ReadJob = {
  owner: MediaKey
  variant: MediaVariant
  read: ReadMediaResource
  policy: MediaFailurePolicy
  priority: MediaPriority
  controller: AbortController
  subscribers: Set<Subscription>
}

const MIB = 1024 * 1024
const IDLE_TTL_MS = 30_000
const FAILURE_COOLDOWN_MS = 5000
const RETRY_DELAYS_MS = [600, 1200, 2400]

function abortFailure(): ReadFailure {
  return { kind: 'aborted', error: new DOMException('媒体读取已取消', 'AbortError') }
}

function retryDelay(failure: HttpFailure, attempt: number) {
  const header = failure.headers?.get?.('Retry-After') ?? failure.retryAfter
  const value = String(header ?? '').trim()
  const parsed = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  const delayMs = Number.isNaN(parsed) ? RETRY_DELAYS_MS[attempt] : parsed
  return Math.max(200, Math.min(5000, delayMs))
}

function streamingFailure(error: unknown, status: number | undefined, attempt: number, generationChanged: boolean): FailedReadTransition {
  if (generationChanged && attempt === 0 && (status === 404 || status === 403 || status === undefined)) return { retryMs: 0 }
  return { kind: status === 404 ? 'missing' : 'failed', error }
}

function failedRead(error: unknown, policy: MediaFailurePolicy, attempt: number, generationChanged: boolean): FailedReadTransition {
  const failure = error as HttpFailure | undefined
  if (failure?.name === 'AbortError') return { kind: 'aborted', error }
  const status = failure?.status ?? failure?.$httpStatus
  if (policy === 'transient-503' && failure && status === 503 && attempt < RETRY_DELAYS_MS.length) {
    return { retryMs: retryDelay(failure, attempt) }
  }
  if (policy === 'streaming-cooldown') return streamingFailure(error, status, attempt, generationChanged)
  return { kind: 'failed', error }
}

function waitForRetry(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const cancel = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

function svgResource(resource: LoadedMediaResource) {
  return /^image\/svg\+xml(?:\s*;|$)/i.test(resource.blob.type)
}

function deliver(subscriber: Subscription, result: ReadResult) {
  if (result.kind === 'loaded' && !subscriber.allowSvg && svgResource(result.resource)) {
    subscriber.finish({ kind: 'failed', error: new TypeError('图片不支持 SVG 格式') })
    return false
  }
  subscriber.finish(result)
  return result.kind === 'loaded'
}

function notifyUrlFailure(options: RetainMediaUrlOptions, result: ReadFailure) {
  if (result.kind === 'missing' && options.onMissing) options.onMissing()
  else if (result.kind === 'aborted') options.onUpdate(undefined)
  else options.onError?.(result.error)
}

function idleBudget(maxEntries = Infinity, maxBytes = Infinity): IdleBudget {
  return { entries: new Set(), bytes: 0, maxEntries, maxBytes }
}

class MediaPool implements ProtectedMediaPool {
  private readonly maxNormal: number
  private readonly maxTotal: number
  private readonly maxEntryBytes: number
  private readonly idleTtlMs: number
  private readonly thumbBudget: IdleBudget
  private readonly fullBudget: IdleBudget
  private readonly defaultPolicy: MediaFailurePolicy
  private readonly scopes = new Map<AbortSignal, Scope>()
  private readonly queued = new Set<ReadJob>()
  private reading = 0
  private normalReading = 0

  constructor(config: ProtectedMediaPoolConfig) {
    this.maxNormal = Math.max(1, config.normalConcurrent ?? 2)
    this.maxTotal = this.maxNormal + Math.max(0, config.highPriorityReserve ?? 0)
    this.maxEntryBytes = config.maxEntryBytes ?? 24 * MIB
    this.idleTtlMs = config.idleTtlMs ?? IDLE_TTL_MS
    this.thumbBudget = idleBudget(config.thumbIdleMaxEntries, config.thumbIdleMaxBytes)
    this.fullBudget = idleBudget(config.fullIdleMaxEntries, config.fullIdleMaxBytes)
    this.defaultPolicy = config.failurePolicy ?? 'none'
  }

  private budgetFor(variant: MediaVariant) {
    return variant === 'thumb' ? this.thumbBudget : this.fullBudget
  }

  private removeIdle(entry: IdleBlob) {
    const { variant, blob } = entry.resource
    clearTimeout(entry.expires)
    entry.owner.idle.delete(variant)
    const budget = this.budgetFor(variant)
    budget.entries.delete(entry)
    budget.bytes -= blob.size
  }

  private trimKey(owner: MediaKey) {
    if (owner.active.size || owner.idle.size || owner.pending.size || owner.failures.size || owner.publishing) return
    if (!this.isCurrent(owner)) return
    owner.scope.keys.delete(owner.key)
    if (owner.scope.keys.size === 0) this.disposeScope(owner.scope)
  }

  private isCurrent(owner: MediaKey) {
    return !owner.scope.signal.aborted && owner.scope.keys.get(owner.key) === owner
  }

  private remember(owner: MediaKey, resource: LoadedMediaResource) {
    const { variant, blob } = resource
    if (!this.isCurrent(owner) || owner.active.has(variant) || owner.idle.has(variant)) return
    const budget = this.budgetFor(variant)
    if (blob.size > Math.min(this.maxEntryBytes, budget.maxBytes) || budget.maxEntries <= 0 || this.idleTtlMs <= 0) return
    const entry: IdleBlob = { owner, resource, expires: setTimeout(() => {
      this.removeIdle(entry)
      this.trimKey(owner)
    }, this.idleTtlMs) }
    owner.idle.set(variant, entry)
    budget.entries.add(entry)
    budget.bytes += blob.size
    this.trimBudget(budget)
  }

  private trimBudget(budget: IdleBudget) {
    for (const oldest of budget.entries) {
      if (budget.entries.size <= budget.maxEntries && budget.bytes <= budget.maxBytes) return
      this.removeIdle(oldest)
      this.trimKey(oldest.owner)
    }
  }

  private getKey(signal: AbortSignal, key: string) {
    let scope = this.scopes.get(signal)
    if (!scope) {
      scope = { signal, keys: new Map(), activeUrls: new Map(), retryGeneration: 0, onAbort: () => this.disposeAll(signal) }
      this.scopes.set(signal, scope)
      signal.addEventListener('abort', scope.onAbort, { once: true })
    }
    let owner = scope.keys.get(key)
    if (!owner) {
      owner = { scope, key, active: new Map(), idle: new Map(), pending: new Map(), failures: new Map(), publishing: 0 }
      scope.keys.set(key, owner)
    }
    return owner
  }

  private findKey(scope: AbortSignal, key: string) {
    if (!scope.aborted) return this.scopes.get(scope)?.keys.get(key)
  }

  private cached(owner: MediaKey, variant: MediaVariant) {
    const active = owner.active.get(variant)
    if (active) return active.resource
    const idle = owner.idle.get(variant)
    if (idle) {
      const { entries } = this.budgetFor(variant)
      entries.delete(idle)
      entries.add(idle)
      return idle.resource
    }
  }

  private clearActive(entry: ActiveUrl) {
    entry.owner.active.delete(entry.resource.variant)
    entry.owner.scope.activeUrls.delete(entry.url)
    URL.revokeObjectURL(entry.url)
  }

  private revoke(entry: ActiveUrl) {
    this.clearActive(entry)
    const consumers = [...entry.consumers]
    entry.consumers.clear()
    for (const onRevoke of consumers) onRevoke()
    this.trimKey(entry.owner)
  }

  private retainActive(entry: ActiveUrl, onRevoke: () => void): MediaUrlLease {
    const consumer = () => onRevoke()
    entry.consumers.add(consumer)
    return {
      release: () => {
        if (!entry.consumers.delete(consumer) || entry.consumers.size) return
        this.clearActive(entry)
        this.remember(entry.owner, entry.resource)
        this.trimKey(entry.owner)
      },
      reject: () => {
        if (entry.consumers.has(consumer)) this.revoke(entry)
      },
    }
  }

  private activate(owner: MediaKey, resource: LoadedMediaResource) {
    const { variant } = resource
    const present = owner.active.get(variant)
    if (present) return present
    const url = URL.createObjectURL(resource.blob)
    const idle = owner.idle.get(variant)
    if (idle) this.removeIdle(idle)
    const entry = { owner, url, resource, consumers: new Set<() => void>() }
    owner.active.set(variant, entry)
    owner.scope.activeUrls.set(url, entry)
    return entry
  }

  private unsubscribe(subscriber: Subscription) {
    subscriber.closed = true
    const job = subscriber.job
    if (!job) return
    subscriber.job = undefined
    job.subscribers.delete(subscriber)
    if (job.subscribers.size === 0) {
      job.owner.pending.delete(job.variant)
      this.queued.delete(job)
      job.controller.abort()
      this.trimKey(job.owner)
    }
  }

  private finish(job: ReadJob, result: ReadResult) {
    const { owner, variant } = job
    if (owner.pending.get(variant) === job) owner.pending.delete(variant)
    this.queued.delete(job)
    let keepBlob = false
    owner.publishing++
    try {
      for (const subscriber of job.subscribers) {
        job.subscribers.delete(subscriber)
        subscriber.job = undefined
        const current = this.isCurrent(owner) ? result : abortFailure()
        if (!subscriber.closed && deliver(subscriber, current)) keepBlob = true
      }
      if (keepBlob && result.kind === 'loaded') this.remember(owner, result.resource)
    } finally {
      owner.publishing--
      this.trimKey(owner)
    }
  }

  private complete(job: ReadJob, result: ReadResult) {
    const { owner, variant, policy } = job
    if (result.kind === 'loaded') {
      owner.failures.delete(variant)
      const resource = this.cached(owner, result.resource.variant) ?? result.resource
      this.finish(job, { kind: 'loaded', resource })
      return
    }
    if (policy === 'streaming-cooldown' && result.kind !== 'aborted') {
      const until = result.kind === 'missing' ? Infinity : Date.now() + FAILURE_COOLDOWN_MS
      owner.failures.set(variant, { result, until })
    }
    this.finish(job, result)
  }

  private async readWithPolicy(job: ReadJob) {
    const { owner, controller, policy, variant, read } = job
    const { signal } = controller
    for (let attempt = 0; !signal.aborted; attempt++) {
      const generation = owner.scope.retryGeneration
      let resource: LoadedMediaResource
      try {
        resource = await read(owner.key, variant, signal)
      } catch (error) {
        if (signal.aborted) return
        const transition = failedRead(error, policy, attempt, generation !== owner.scope.retryGeneration)
        if (!('retryMs' in transition)) {
          this.complete(job, transition)
          return
        }
        if (transition.retryMs) await waitForRetry(transition.retryMs, signal)
        continue
      }
      if (signal.aborted) return
      this.complete(job, resource.blob.size
        ? { kind: 'loaded', resource }
        : { kind: 'failed', error: new TypeError('媒体内容为空') })
      return
    }
  }

  private async run(job: ReadJob, normal: boolean) {
    try {
      await this.readWithPolicy(job)
    } finally {
      // 即使读取方忽略取消，仍等传输真正结束才归还并发名额。
      this.reading--
      if (normal) this.normalReading--
      this.pump()
    }
  }

  private nextJob() {
    for (const job of this.queued) {
      if (job.priority === 'high') return job
    }
    if (this.normalReading < this.maxNormal) return this.queued.values().next().value
  }

  private pump() {
    while (this.reading < this.maxTotal && this.queued.size) {
      const job = this.nextJob()
      if (!job) return
      const normal = job.priority === 'normal'
      this.queued.delete(job)
      this.reading++
      if (normal) this.normalReading++
      void this.run(job, normal)
    }
  }

  private cachedFailure(owner: MediaKey, variant: MediaVariant) {
    const failure = owner.failures.get(variant)
    if (!failure) return
    if (failure.until > Date.now()) return failure.result
    owner.failures.delete(variant)
  }

  private subscribe(owner: MediaKey, options: MediaReadOptions, subscriber: Subscription) {
    const variant = options.variant ?? 'original'
    const resource = this.cached(owner, variant) ?? this.cached(owner, 'original')
    if (resource) {
      deliver(subscriber, { kind: 'loaded', resource })
      return
    }
    const policy = options.failurePolicy ?? this.defaultPolicy
    const failure = policy === 'streaming-cooldown' ? this.cachedFailure(owner, variant) : undefined
    if (failure) {
      subscriber.finish(failure)
      return
    }
    const priority = options.priority ?? 'normal'
    let job = owner.pending.get(variant)
    if (!job) {
      job = { owner, variant, priority, policy, read: options.read, controller: new AbortController(), subscribers: new Set() }
      owner.pending.set(variant, job)
      this.queued.add(job)
    } else if (priority === 'high') {
      job.priority = 'high'
    }
    subscriber.job = job
    job.subscribers.add(subscriber)
    this.pump()
  }

  private disposeKey(owner: MediaKey) {
    for (const job of owner.pending.values()) {
      job.controller.abort()
      this.finish(job, abortFailure())
    }
    for (const entry of owner.active.values()) this.revoke(entry)
    for (const idle of owner.idle.values()) this.removeIdle(idle)
  }

  private disposeScope(scope: Scope) {
    this.scopes.delete(scope.signal)
    scope.signal.removeEventListener('abort', scope.onAbort)
    const keys = [...scope.keys.values()]
    scope.keys.clear()
    for (const owner of keys) this.disposeKey(owner)
  }

  peekActiveUrl(scope: AbortSignal, key: string, variant: MediaVariant = 'original') {
    const active = this.findKey(scope, key)?.active
    const entry = active?.get(variant) ?? active?.get('original')
    if (entry?.consumers.size) return { url: entry.url, resource: entry.resource }
  }

  peekBlob(scope: AbortSignal, key: string, variant: MediaVariant = 'original') {
    const owner = this.findKey(scope, key)
    if (owner) return this.cached(owner, variant) ?? this.cached(owner, 'original')
  }

  loadBlob(scope: AbortSignal, key: string, options: LoadMediaBlobOptions): Promise<LoadedMediaResource> {
    const { signal } = options
    if (scope.aborted || signal?.aborted) return Promise.reject(abortFailure().error)
    const owner = this.getKey(scope, key)
    return new Promise((resolve, reject) => {
      const abort = () => {
        this.unsubscribe(subscriber)
        reject(abortFailure().error)
      }
      const subscriber: Subscription = {
        allowSvg: true,
        finish(result) {
          signal?.removeEventListener('abort', abort)
          if (result.kind === 'loaded') resolve(result.resource)
          else reject(result.error)
        },
      }
      signal?.addEventListener('abort', abort, { once: true })
      this.subscribe(owner, options, subscriber)
    })
  }

  retainUrl(scope: AbortSignal, key: string, options: RetainMediaUrlOptions): MediaUrlLease {
    if (scope.aborted) {
      options.onUpdate(undefined)
      return { release() {}, reject() {} }
    }
    const owner = this.getKey(scope, key)
    let active: MediaUrlLease | undefined
    const subscriber: Subscription = {
      allowSvg: options.allowSvg ?? false,
      finish: result => {
        if (result.kind === 'loaded') {
          const entry = this.activate(owner, result.resource)
          active = this.retainActive(entry, () => {
            active = undefined
            options.onUpdate(undefined)
          })
          options.onUpdate({ url: entry.url, resource: entry.resource })
        } else {
          notifyUrlFailure(options, result)
        }
      },
    }
    this.subscribe(owner, options, subscriber)
    return {
      release: () => {
        if (subscriber.closed) return
        this.unsubscribe(subscriber)
        if (!active) return
        active.release()
        active = undefined
        options.onUpdate(undefined)
      },
      reject: () => active?.reject(),
    }
  }

  retainActiveUrl(scope: AbortSignal, blobUrl: string, onRevoke: () => void) {
    if (scope.aborted) return
    const entry = this.scopes.get(scope)?.activeUrls.get(blobUrl)
    if (entry?.consumers.size) return this.retainActive(entry, onRevoke)
  }

  invalidateFailures(signal: AbortSignal) {
    const scope = this.scopes.get(signal)
    if (!scope || signal.aborted) return
    scope.retryGeneration++
    for (const owner of scope.keys.values()) {
      owner.failures.clear()
      this.trimKey(owner)
    }
  }

  evict(scope: AbortSignal, key: string) {
    const owner = this.findKey(scope, key)
    if (!owner) return
    owner.scope.keys.delete(key)
    this.disposeKey(owner)
    if (owner.scope.keys.size === 0 && this.scopes.get(scope) === owner.scope) this.disposeScope(owner.scope)
  }

  disposeAll(signal?: AbortSignal) {
    if (signal) {
      const scope = this.scopes.get(signal)
      if (scope) this.disposeScope(scope)
      return
    }
    for (const scope of [...this.scopes.values()]) this.disposeScope(scope)
  }
}

export function createProtectedMediaPool(config: ProtectedMediaPoolConfig = {}): ProtectedMediaPool {
  return new MediaPool(config)
}


export const documentCardPool = createProtectedMediaPool({
  normalConcurrent: 4, highPriorityReserve: 0, fullIdleMaxBytes: 16 * MIB,
  maxEntryBytes: 16 * MIB, idleTtlMs: 30_000, failurePolicy: 'none',
})

export const sharedMediaPool = createProtectedMediaPool({
  normalConcurrent: 2, highPriorityReserve: 1, thumbIdleMaxEntries: 256,
  thumbIdleMaxBytes: 32 * MIB, fullIdleMaxEntries: 64, fullIdleMaxBytes: 96 * MIB,
  maxEntryBytes: 24 * MIB, failurePolicy: 'transient-503',
})
