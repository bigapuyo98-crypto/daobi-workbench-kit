import { sharedMediaPool, type ActiveMediaUrl, type MediaUrlLease, type ReadMediaResource } from './mediaPool'
import {
  applyProtectedFile, isRasterProtectedFile, RESOURCE_PREVIEW_EVENT, responseFileName,
  type LoadedProtectedFile, type ResourcePreviewDetail,
} from './protectedResource'

export interface RewriteProtectedMediaOptions {
  scope: AbortSignal
  resolveKey?: (source: string) => string | null | undefined
}

export interface ProtectedMediaRequest {
  key: string
  read: ReadMediaResource
}

export interface HydrateProtectedMediaOptions {
  scope: AbortSignal
  resolve: (source: string) => ProtectedMediaRequest | null | undefined
}

export interface ProtectedViewerUrlOptions {
  blobUrl?: string
  resourceKey: string
  read: ReadMediaResource
  onRevoke: () => void
}

export interface ProtectedViewerUrl {
  url: string
  lease: MediaUrlLease
}

const PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
const PROTECTED_SOURCE = /^(?:storage:\/\/[\w-]+\/)?(?:provider|resource|local|minio|cos|tos|s3|oss|ks3|obs):\/\/\S+$/i
const CANDIDATES = 'img, a.protected-resource-card[data-protected-resource]'

type Candidate = HTMLImageElement | HTMLAnchorElement
type Visibility = { display: string; paragraph: HTMLElement | null; paragraphDisplay: string }
type Binding = {
  root: ParentNode
  node: Candidate
  img: HTMLImageElement
  source: string
  key: string
  scope: AbortSignal
  state: 'pending' | 'loaded' | 'failed' | 'released'
  lease?: MediaUrlLease
  hidden?: Visibility
  removeClick?: () => void
  done: Promise<void>
  settle: () => void
}

const roots = new WeakMap<ParentNode, Set<Binding>>()
const elements = new WeakMap<Candidate, Binding>()
const scopeBindings = new WeakMap<AbortSignal, { bindings: Set<Binding>; abort: () => void }>()

function loadedFile({ url, resource }: ActiveMediaUrl, source: string): LoadedProtectedFile {
  return { blob: resource.blob, blobURL: url, fileName: resource.fileName || responseFileName(null, source) }
}

function placeholder(img: HTMLImageElement) {
  img.setAttribute('src', PLACEHOLDER)
  img.removeAttribute('srcset')
  img.removeAttribute('data-auth-hydrated')
  img.dataset.imgLoading = '1'
}

function renderImage(img: HTMLImageElement, url: string) {
  img.setAttribute('src', url)
  img.removeAttribute('srcset')
  img.removeAttribute('data-img-loading')
}

function rewriteImage(img: HTMLImageElement, { scope, resolveKey }: RewriteProtectedMediaOptions): boolean {
  const source = img.getAttribute('src')?.trim() ?? ''
  if (!PROTECTED_SOURCE.test(source)) return false
  const key = resolveKey ? resolveKey(source) : source
  const active = key ? sharedMediaPool.peekActiveUrl(scope, key) : undefined
  img.dataset.protectedSrc = source
  if (!active) placeholder(img)
  else if (isRasterProtectedFile(active.resource)) renderImage(img, active.url)
  else applyProtectedFile(img, loadedFile(active, source), source)
  return true
}

export function rewriteProtectedMediaHtml(html: string, options: RewriteProtectedMediaOptions): string {
  if (typeof document === 'undefined' || !/<img[\s/>]/i.test(html)) return html
  const template = document.createElement('template')
  template.innerHTML = html
  let changed = false
  for (const img of template.content.querySelectorAll<HTMLImageElement>('img[src]')) {
    if (rewriteImage(img, options)) changed = true
  }
  return changed ? template.innerHTML : html
}

function show(binding: Binding) {
  const { img, hidden } = binding
  if (!hidden) return
  img.style.display = hidden.display
  img.removeAttribute('data-protected-hidden')
  if (hidden.paragraph) {
    hidden.paragraph.style.display = hidden.paragraphDisplay
    hidden.paragraph.removeAttribute('data-protected-hidden')
  }
  binding.hidden = undefined
}

function hide(binding: Binding) {
  const { img } = binding
  const parent = img.parentElement
  const paragraph = parent?.tagName === 'P' && parent.children.length === 1 && !parent.textContent?.trim() ? parent : null
  binding.hidden = { display: img.style.display, paragraph, paragraphDisplay: paragraph?.style.display ?? '' }
  img.style.display = 'none'
  img.dataset.protectedHidden = '1'
  if (paragraph) {
    paragraph.style.display = 'none'
    paragraph.dataset.protectedHidden = '1'
  }
}

function trackNode(binding: Binding, node: Candidate) {
  elements.delete(binding.node)
  binding.node = node
  elements.set(node, binding)
}

function reset(binding: Binding) {
  const { img, node } = binding
  binding.removeClick?.()
  binding.removeClick = undefined
  if (node !== img) {
    node.replaceWith(img)
    trackNode(binding, img)
  }
  show(binding)
  placeholder(img)
}

function stopBinding(binding: Binding) {
  binding.state = 'released'
  reset(binding)
  elements.delete(binding.node)
  const rootBindings = roots.get(binding.root)
  rootBindings?.delete(binding)
  if (rootBindings?.size === 0) roots.delete(binding.root)
  const scope = scopeBindings.get(binding.scope)
  scope?.bindings.delete(binding)
  if (scope?.bindings.size === 0) {
    binding.scope.removeEventListener('abort', scope.abort)
    scopeBindings.delete(binding.scope)
  }
  binding.lease?.release()
  binding.lease = undefined
  binding.settle()
}

function trackBinding(binding: Binding) {
  const { root, scope, node } = binding
  elements.set(node, binding)
  let rootBindings = roots.get(root)
  if (!rootBindings) roots.set(root, rootBindings = new Set())
  rootBindings.add(binding)
  let current = scopeBindings.get(scope)
  if (!current) {
    const bindings = new Set<Binding>()
    const abort = () => bindings.forEach(stopBinding)
    current = { bindings, abort }
    scopeBindings.set(scope, current)
    scope.addEventListener('abort', abort, { once: true })
  }
  current.bindings.add(binding)
}

function attachPreview(binding: Binding, link: HTMLAnchorElement, file: LoadedProtectedFile) {
  const { scope } = binding
  function preview(event: MouseEvent) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    const view = link.ownerDocument.defaultView
    if (!view) return
    const lease = sharedMediaPool.retainActiveUrl(scope, file.blobURL, () => {})
    if (!lease) {
      event.preventDefault()
      return
    }
    const detail: ResourcePreviewDetail = { file, scope, lease }
    const handled = !view.dispatchEvent(new CustomEvent(RESOURCE_PREVIEW_EVENT, { detail, cancelable: true }))
    if (handled || scope.aborted) event.preventDefault()
    if (!handled) lease.release()
    event.stopPropagation()
  }
  link.addEventListener('click', preview)
  binding.removeClick = () => link.removeEventListener('click', preview)
}

function render(binding: Binding, active: ActiveMediaUrl) {
  const { img, node, source } = binding
  show(binding)
  const file = loadedFile(active, source)
  if (isRasterProtectedFile(file)) {
    if (node !== img) {
      node.replaceWith(img)
      trackNode(binding, img)
    }
    renderImage(img, active.url)
    img.dataset.authHydrated = '1'
  } else {
    const link = applyProtectedFile(img, file, source)
    if (node !== img) node.replaceWith(link)
    trackNode(binding, link)
    attachPreview(binding, link, file)
  }
  binding.state = 'loaded'
}

function asImage(node: Candidate, source: string) {
  if (node.tagName === 'IMG') return node as HTMLImageElement
  const img = node.ownerDocument.createElement('img')
  img.alt = node.textContent ?? ''
  img.dataset.protectedSrc = source
  return img
}

function sourceOf(node: Candidate) {
  return (node.dataset.protectedSrc || node.dataset.protectedResource || node.getAttribute('src') || '').trim()
}

function markFailure(binding: Binding) {
  binding.img.dataset.authHydrated = '0'
  binding.state = 'failed'
  binding.settle()
}

function beginBinding(root: ParentNode, node: Candidate, source: string, scope: AbortSignal, request: ProtectedMediaRequest) {
  const img = asImage(node, source)
  img.dataset.protectedSrc = source
  let settle!: () => void
  const done = new Promise<void>(resolve => { settle = resolve })
  const binding: Binding = { root, node, img, source, scope, key: request.key, state: 'pending', done, settle }
  trackBinding(binding)
  const active = sharedMediaPool.peekActiveUrl(scope, request.key)
  const displayedUrl = node.getAttribute(node === img ? 'src' : 'href')
  if (!active || active.url !== displayedUrl) reset(binding)

  function current() {
    if (binding.state === 'released') return false
    if (!(root as Node).contains(binding.node) || sourceOf(binding.node) !== source) {
      stopBinding(binding)
      return false
    }
    return true
  }

  const lease = sharedMediaPool.retainUrl(scope, request.key, {
    read: request.read,
    allowSvg: true,
    failurePolicy: 'streaming-cooldown',
    onUpdate(value) {
      if (!current()) return
      if (value) render(binding, value)
      else {
        reset(binding)
        binding.state = 'failed'
      }
      settle()
    },
    onMissing() {
      if (!current()) return
      if (binding.node !== img) reset(binding)
      hide(binding)
      markFailure(binding)
    },
    onError() { if (current()) markFailure(binding) },
  })
  if (binding.state === 'released') lease.release()
  else binding.lease = lease
  return done
}

function reusable(binding: Binding, root: ParentNode, scope: AbortSignal, source: string, key: string | undefined) {
  return binding.root === root && binding.scope === scope && binding.key === key && binding.source === source
    && (binding.state === 'pending' || binding.state === 'loaded')
}

function hydrateCandidate(root: ParentNode, node: Candidate, { scope, resolve }: HydrateProtectedMediaOptions) {
  const source = sourceOf(node)
  if (!source) return
  const request = scope.aborted ? undefined : resolve(source)
  const bound = elements.get(node)
  if (bound && reusable(bound, root, scope, source, request?.key)) return bound.done
  if (bound) stopBinding(bound)
  const candidate = bound?.img ?? node
  if (request?.key) return beginBinding(root, candidate, source, scope, request)
  if (bound || node.dataset.protectedSrc || node.dataset.protectedResource || PROTECTED_SOURCE.test(source)) {
    const img = asImage(candidate, source)
    if (img !== candidate) candidate.replaceWith(img)
    img.dataset.protectedSrc = source
    placeholder(img)
  }
}

export async function hydrateProtectedMedia(root: ParentNode | null | undefined, options: HydrateProtectedMediaOptions): Promise<void> {
  if (!root) return
  const nodes = new Set(root.querySelectorAll<Candidate>(CANDIDATES))
  for (const binding of roots.get(root) ?? []) {
    if (!nodes.has(binding.node)) stopBinding(binding)
  }
  await Promise.all(Array.from(nodes, node => hydrateCandidate(root, node, options)))
}

export function releaseProtectedMediaRoot(root: ParentNode | null | undefined): void {
  if (root) roots.get(root)?.forEach(stopBinding)
}

export function acquireProtectedViewerUrl(scope: AbortSignal, { blobUrl, resourceKey, read, onRevoke }: ProtectedViewerUrlOptions): Promise<ProtectedViewerUrl> {
  const lease = blobUrl ? sharedMediaPool.retainActiveUrl(scope, blobUrl, onRevoke) : undefined
  if (lease && blobUrl) return Promise.resolve({ url: blobUrl, lease })
  return new Promise((resolve, reject) => {
    let active: ActiveMediaUrl | undefined
    let released = false
    const acquired = sharedMediaPool.retainUrl(scope, resourceKey, {
      read,
      priority: 'high',
      allowSvg: true,
      onUpdate(value) {
        const previous = active
        active = value
        if (value) {
          // 缓存命中时回调同步执行，等租约赋值后交给查看器。
          queueMicrotask(() => {
            if (active === value) resolve({ url: value.url, lease: viewerLease })
          })
        } else {
          if (previous && !released) onRevoke()
          reject(new DOMException('查看器资源已取消', 'AbortError'))
        }
      },
      onError: reject,
    })
    const viewerLease: MediaUrlLease = {
      release() {
        released = true
        acquired.release()
      },
      reject: acquired.reject,
    }
  })
}

export function clearProtectedMediaFailures(scope: AbortSignal): void {
  sharedMediaPool.invalidateFailures(scope)
}
