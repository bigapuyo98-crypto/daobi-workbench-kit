<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { getDocument, type OnProgressParameters, type PDFDocumentLoadingTask, type PDFDocumentProxy } from 'pdfjs-dist'
import { createPdfRenderQueue, pdfScrollWindow } from './pdfWindowScheduler'
import {
  TOP_GAP,
  computePdfBottomSpacer,
  computePdfVisibleWindow,
  locatePdfReading,
  pickPdfCurrentPage,
  projectPdfReading,
  type PdfPageBox,
  type PdfReading,
} from './pdfReadingModel'
import PdfPageCanvas from './PdfPageCanvas.vue'

type PdfSource = NonNullable<Parameters<typeof getDocument>[0]>

const props = withDefaults(defineProps<{
  loadSource: (signal: AbortSignal) => PdfSource | Promise<PdfSource>
  onUnauthorizedRetry?: () => Promise<unknown>
  assetsBaseUrl: string
  active: boolean
  fileName: string
  allowDownload?: boolean
  knowledgeDrawer?: boolean
  scrollRoot?: HTMLElement | null
  readingBlocks?: HTMLElement[]
}>(), { allowDownload: true })
const emit = defineEmits<{ 'scroll-target': [element: HTMLElement | null] }>()
const scroll = ref<HTMLElement | null>(null)
const controlsRef = ref<HTMLElement | null>(null)
const isFlow = computed(() => Boolean(props.knowledgeDrawer && props.scrollRoot))
const drawerViewport = computed<HTMLElement | null>(() => (props.knowledgeDrawer ? (props.scrollRoot ?? scroll.value) : null))
const viewportHeight = ref(0)
const stickyOcclusion = ref(0)
let boundScrollRoot: HTMLElement | null = null
type DrawerReading = PdfReading | { kind: 'top' } | { kind: 'block'; element: HTMLElement; offsetPx: number }
let reading: DrawerReading = { kind: 'top' }
let original: { top: number; projected: number } | undefined
let lastTop = 0
let layoutRevision = 0
let anchorLock: { viewport: HTMLElement; previous: string } | undefined
const pdf = shallowRef<PDFDocumentProxy>()
const pageNumber = ref(1)
const pageCount = ref(0)
const pageInput = ref(1)
const zoom = ref(1)
const fitWidth = ref(800)
const busy = ref(false)
const error = ref('')
const receivedKB = ref(0)
const wanted = ref(new Set([1]))
const ratios = ref<Record<number, number>>({})
const failures = ref<Record<number, string>>({})
const retries = ref<Record<number, number>>({})
const firstRatio = ref(1.414)
const elements = new Map<number, HTMLElement>()
const visiblePages = new Set<number>()
let enqueue = createPdfRenderQueue()
let loadingTask: PDFDocumentLoadingTask | undefined
let sourceController: AbortController | undefined
let stallTimer: ReturnType<typeof setTimeout> | undefined
let resizeTimer: ReturnType<typeof setTimeout> | undefined
let resizeObserver: ResizeObserver | undefined
let intersection: IntersectionObserver | undefined
let scrollFrame = 0

function clearTimer() { if (stallTimer) clearTimeout(stallTimer); stallTimer = undefined }
function armTimer(signal: AbortSignal) {
  clearTimer()
  stallTimer = setTimeout(() => {
    if (signal.aborted || !busy.value) return
    dispose()
    error.value = '文件读取暂时没有响应，请重试。'
  }, 90000)
}
function dispose() {
  sourceController?.abort()
  sourceController = undefined
  cancelProjection()
  reading = { kind: 'top' }
  original = undefined
  lastTop = 0
  clearTimer()
  if (resizeTimer) clearTimeout(resizeTimer)
  disconnectPages()
  if (scrollFrame) cancelAnimationFrame(scrollFrame)
  scrollFrame = 0
  void loadingTask?.destroy().catch(() => {})
  loadingTask = undefined
  pdf.value = undefined
  enqueue = createPdfRenderQueue()
  pageNumber.value = pageInput.value = 1
  pageCount.value = 0
  zoom.value = 1
  busy.value = false
  error.value = ''
  receivedKB.value = 0
  ratios.value = {}
  failures.value = {}
  retries.value = {}
  wanted.value = new Set([1])
}
function pageElement(page: number, value: unknown) {
  const previous = elements.get(page)
  if (previous === value) return
  if (previous) intersection?.unobserve(previous)
  if (value instanceof HTMLElement) {
    elements.set(page, value)
    intersection?.observe(value)
  } else elements.delete(page)
}
function getStickyOcclusion(vp: HTMLElement): number {
  const controls = controlsRef.value
  if (!controls) return 0
  if (isFlow.value) {
    const stickyTop = Number.parseFloat(getComputedStyle(controls).top) || 0
    return Math.max(0, stickyTop + controls.getBoundingClientRect().height)
  }
  const vpRect = vp.getBoundingClientRect()
  return Math.max(0, Math.min(vpRect.height, controls.getBoundingClientRect().bottom - vpRect.top))
}
function getDrawerMetrics(vp: HTMLElement) {
  const vpRect = vp.getBoundingClientRect()
  const controlsBottom = controlsRef.value ? controlsRef.value.getBoundingClientRect().bottom : vpRect.top
  const currentOcclusion = Math.max(0, Math.min(vpRect.height, controlsBottom - vpRect.top))
  const targetOcclusion = getStickyOcclusion(vp)
  return { vpRect, occlusion: targetOcclusion, visibleTop: vpRect.top + currentOcclusion, visibleBottom: vpRect.bottom }
}
const bottomSpacerHeight = computed(() => {
  if (!props.knowledgeDrawer || pageCount.value <= 0) return 0
  const lastHeight = (ratios.value[pageCount.value] || firstRatio.value) * fitWidth.value * zoom.value
  const visibleHeight = Math.max(0, viewportHeight.value - stickyOcclusion.value)
  return computePdfBottomSpacer(visibleHeight, lastHeight)
})
function syncDrawerViewportMetrics() {
  const vp = drawerViewport.value
  if (!vp) return
  const { vpRect, occlusion } = getDrawerMetrics(vp)
  viewportHeight.value = vpRect.height
  stickyOcclusion.value = occlusion
}
function visibleBoxes(vp: HTMLElement) {
  const { visibleTop, visibleBottom } = getDrawerMetrics(vp)
  // 滚动条可一次跨多页。交集通知尚未到达时，直接在有序页槽中找首个可见页。
  let first = 1, end = pageCount.value
  while (first < end) {
    const middle = Math.floor((first + end) / 2)
    const slot = elements.get(middle)
    if (slot && slot.getBoundingClientRect().bottom <= visibleTop) first = middle + 1
    else end = middle
  }
  const boxes: PdfPageBox[] = []
  for (let page = first; page <= pageCount.value; page++) {
    const rect = elements.get(page)?.getBoundingClientRect()
    if (!rect || rect.top >= visibleBottom) break
    if (rect.bottom > visibleTop) boxes.push({ page, top: rect.top, bottom: rect.bottom })
  }
  return { boxes, visibleTop, visibleBottom }
}
function setWindow(pages: number[]) {
  if (pages.length !== wanted.value.size || pages.some(page => !wanted.value.has(page))) {
    wanted.value = new Set(pages)
  }
}
function updateDrawerWindow() {
  const vp = drawerViewport.value
  if (!vp || !pdf.value || anchorLock) return
  const { boxes } = visibleBoxes(vp)
  setWindow(computePdfVisibleWindow(boxes.map(b => b.page), pageCount.value))
}
function updateWindow() {
  if (!scroll.value || !pdf.value) return
  const pages = [...visiblePages].sort((a, b) => a - b)
  if (!pages.length) return
  const center = scroll.value.getBoundingClientRect().top + scroll.value.clientHeight * .3
  const current = pages.find(page => (elements.get(page)?.getBoundingClientRect().bottom || 0) > center) || pages[pages.length - 1]
  if (pageNumber.value !== current) pageNumber.value = pageInput.value = current
  setWindow(pdfScrollWindow(pages, pageCount.value))
}
function syncVisibleWindow() {
  if (props.knowledgeDrawer) updateDrawerWindow()
  else updateWindow()
}
function onScroll(event: Event) {
  if (props.knowledgeDrawer) {
    const vp = drawerViewport.value
    if (!vp || event.currentTarget !== vp) return
    recordMovement(vp)
  }
  if (scrollFrame) return
  scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; syncVisibleWindow() })
}
function bindViewport(next: HTMLElement | null) {
  cancelProjection()
  const nextRoot = isFlow.value ? next : null
  if (boundScrollRoot) {
    boundScrollRoot.removeEventListener('scroll', onScroll)
    resizeObserver?.unobserve(boundScrollRoot)
  }
  boundScrollRoot = nextRoot
  if (nextRoot) {
    nextRoot.addEventListener('scroll', onScroll, { passive: true })
    resizeObserver?.observe(nextRoot)
  }
  if (!next) return
  lastTop = next.scrollTop
  emit('scroll-target', next)
  refreshDrawerLayout()
  if (pdf.value && props.active) observePages()
}
function disconnectPages() {
  intersection?.disconnect()
  intersection = undefined
  visiblePages.clear()
}
function observePages() {
  disconnectPages()
  const root = props.knowledgeDrawer ? drawerViewport.value : scroll.value
  intersection = new IntersectionObserver((entries, observer) => {
    if (observer !== intersection) return
    if (props.knowledgeDrawer) return updateDrawerWindow()
    for (const entry of entries) {
      const page = Number((entry.target as HTMLElement).dataset.page)
      if (entry.isIntersecting) visiblePages.add(page)
      else visiblePages.delete(page)
    }
    updateWindow()
  }, { root, threshold: 0 })
  for (const element of elements.values()) intersection.observe(element)
}
function pageReady(page: number) {
  busy.value = false
  clearTimer()
  delete failures.value[page]
  if (page === 1 && pageCount.value > 1 && pageNumber.value === 1) wanted.value = new Set([...wanted.value, 2])
}
function pageFailure(page: number, message: string) {
  busy.value = false
  clearTimer()
  failures.value[page] = message
}
function responseStatus(reason: unknown) {
  if (reason && typeof reason === 'object' && 'status' in reason) return reason.status
}
function loadError(reason: unknown) {
  if (reason && typeof reason === 'object' && 'name' in reason && reason.name === 'PasswordException') {
    return props.allowDownload ? '此 PDF 已加密，请下载后输入密码打开。' : '此 PDF 已加密，当前账号无法直接预览。'
  }
  const status = responseStatus(reason)
  if (status === 401) return '登录已过期，请重新登录后预览。'
  if (status === 403) return '你没有权限预览此文件。'
  return reason instanceof Error && reason.message ? reason.message : 'PDF 加载失败，请重试。'
}
function pageWidth(containerWidth: number) {
  return Math.min(1000, Math.max(200, containerWidth - 32))
}
async function openDocument(signal: AbortSignal) {
  const options = await props.loadSource(signal)
  if (signal.aborted) return
  const assets = props.assetsBaseUrl.replace(/\/+$/, '') + '/'
  const task = getDocument({
    ...options,
    cMapUrl: assets + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: assets + 'standard_fonts/', wasmUrl: assets + 'wasm/', iccUrl: assets + 'iccs/',
  })
  loadingTask = task
  task.onProgress = ({ loaded }: OnProgressParameters) => {
    if (signal.aborted) return
    receivedKB.value = Math.round(loaded / 1024)
    if (busy.value) armTimer(signal)
  }
  const document = await task.promise
  if (signal.aborted) return
  const first = await document.getPage(1)
  if (signal.aborted) return
  const viewport = first.getViewport({ scale: 1 })
  firstRatio.value = viewport.height / viewport.width
  fitWidth.value = pageWidth(scroll.value?.clientWidth || 832)
  pageCount.value = document.numPages
  pdf.value = document
  await nextTick()
  if (signal.aborted) return
  refreshDrawerLayout()
  observePages()
}
async function openWithRefresh(signal: AbortSignal) {
  try {
    await openDocument(signal)
  } catch (reason) {
    const refresh = props.onUnauthorizedRetry
    if (signal.aborted || responseStatus(reason) !== 401 || !refresh) throw reason
    // 同一文档只替换失败的加载任务，保留用户等待期间的阅读位置。
    void loadingTask?.destroy().catch(() => {})
    loadingTask = undefined
    try { await refresh() } catch { throw reason }
    if (!signal.aborted) await openDocument(signal)
  }
}
async function load() {
  dispose()
  if (!props.active) return
  sourceController = new AbortController()
  const { signal } = sourceController
  busy.value = true
  if (scroll.value) scroll.value.scrollTop = 0
  if (isFlow.value && props.scrollRoot) props.scrollRoot.scrollTop = 0
  armTimer(signal)
  try {
    await openWithRefresh(signal)
  } catch (reason) {
    if (signal.aborted) return
    dispose()
    error.value = loadError(reason)
  }
}
function readPosition(vp: HTMLElement): DrawerReading {
  const { vpRect, occlusion } = getDrawerMetrics(vp)
  if (isFlow.value && vp.scrollTop === 0) return { kind: 'top' }
  const line = vpRect.top + occlusion
  const first = elements.get(1)?.getBoundingClientRect()
  if (isFlow.value && (!first || first.top > line + TOP_GAP + 1)) {
    const blocks = props.readingBlocks ?? []
    const element = [...blocks].reverse().find(block => block.getBoundingClientRect().top <= vpRect.top) ?? blocks[0]
    if (element) return { kind: 'block', element, offsetPx: vpRect.top - element.getBoundingClientRect().top }
  }
  const { boxes, visibleTop, visibleBottom } = visibleBoxes(vp)
  const page = pickPdfCurrentPage(boxes, visibleTop, visibleBottom)
  const box = boxes.find(item => item.page === page)
  return box ? locatePdfReading(box, visibleTop) : reading
}

function projectPosition(vp: HTMLElement) {
  if (reading.kind === 'top') return 0
  const { vpRect, occlusion } = getDrawerMetrics(vp)
  if (reading.kind === 'block') {
    if (!isFlow.value || !reading.element.isConnected) return 0
    return Math.round(reading.element.getBoundingClientRect().top - vpRect.top + vp.scrollTop + reading.offsetPx)
  }
  const rect = elements.get(reading.page)?.getBoundingClientRect()
  if (!rect) return 0
  return projectPdfReading(reading, rect.top - vpRect.top + vp.scrollTop, rect.height, occlusion)
}

function setReading(position: DrawerReading) {
  reading = position
  original = undefined
  const page = 'page' in position ? position.page : 1
  if (pageNumber.value !== page) pageNumber.value = pageInput.value = page
}

function recordMovement(vp: HTMLElement) {
  if (!props.active || vp.scrollTop === lastTop) return
  if (isFlow.value && document.fullscreenElement?.contains(scroll.value)) return
  // 视口变高时浏览器会先发 scroll 再通知 ResizeObserver，此时留白仍按旧尺寸计算。
  if (vp.getBoundingClientRect().height !== viewportHeight.value) {
    refreshDrawerLayout()
    return
  }
  lastTop = vp.scrollTop
  // 浏览器可能已自动补偿上方内容变高；目标仍在阅读线上时无需重采样。
  if (Math.abs(projectPosition(vp) - lastTop) <= 1) return
  cancelProjection()
  setReading(readPosition(vp))
}

function captureReading() {
  const vp = drawerViewport.value
  if (!vp || !props.active) return
  recordMovement(vp)
  if (isFlow.value) original = { top: vp.scrollTop, projected: projectPosition(vp) }
}

function cancelProjection() {
  layoutRevision++
  if (!anchorLock) return
  anchorLock.viewport.style.overflowAnchor = anchorLock.previous
  anchorLock = undefined
}

function projectAfterLayout() {
  const vp = drawerViewport.value
  if (!vp || !props.active) return
  // 首页尚未生成页槽时，外层已能阅读并重排元数据和摘要。
  if (!pdf.value && !(isFlow.value && reading.kind === 'block')) return
  const revision = ++layoutRevision
  if (!anchorLock) {
    anchorLock = { viewport: vp, previous: vp.style.overflowAnchor }
    vp.style.overflowAnchor = 'none'
  }
  void nextTick(() => {
    if (revision !== layoutRevision) return
    const projected = projectPosition(vp)
    const top = isFlow.value && original?.projected === projected ? original.top : projected
    if (vp.scrollTop !== top) vp.scrollTo({ top, behavior: 'instant' })
    lastTop = vp.scrollTop
    cancelProjection()
    updateDrawerWindow()
  })
}

function refreshDrawerLayout() {
  const vp = drawerViewport.value
  const width = scroll.value?.clientWidth
  if (!vp || !width || !props.active) return
  syncDrawerViewportMetrics()
  fitWidth.value = pageWidth(width)
  projectAfterLayout()
}
function goToPage(value: number) {
  if (!pdf.value) return
  const target = Math.min(pageCount.value, Math.max(1, Math.round(Number(value) || 1)))
  pageNumber.value = pageInput.value = target
  const windowFor = props.knowledgeDrawer ? computePdfVisibleWindow : pdfScrollWindow
  setWindow(windowFor([target], pageCount.value))
  if (props.knowledgeDrawer) {
    setReading({ kind: 'page', page: target, fraction: 0 })
    projectAfterLayout()
    return
  }
  scrollToCurrentPage()
}
function scrollToCurrentPage() {
  const element = elements.get(pageNumber.value)
  if (element && scroll.value) scroll.value.scrollTo({ top: Math.max(0, element.offsetTop - TOP_GAP), behavior: 'instant' })
}
function changeZoom(value: number) {
  if (props.knowledgeDrawer) captureReading()
  zoom.value = Math.min(2, Math.max(.5, value))
  if (props.knowledgeDrawer) {
    projectAfterLayout()
    return
  }
  void nextTick(() => {
    scrollToCurrentPage()
    updateWindow()
  })
}
defineExpose({ captureReading })
watch([drawerViewport, scroll], ([drawer, inner]) => bindViewport(drawer ?? inner), { flush: 'post' })
watch(() => props.readingBlocks, (blocks, previous) => {
  for (const block of previous ?? []) resizeObserver?.unobserve(block)
  for (const block of blocks ?? []) resizeObserver?.observe(block)
  refreshDrawerLayout()
}, { flush: 'post' })
watch(busy, projectAfterLayout)
function pageSize(page: number, height: number) {
  const ratio = height / (fitWidth.value * zoom.value)
  if (ratios.value[page] === ratio) return
  ratios.value[page] = ratio
  if (props.knowledgeDrawer) projectAfterLayout()
}
watch([() => props.loadSource, () => props.active, () => props.assetsBaseUrl], () => { void load() }, { immediate: true })
onMounted(() => {
  resizeObserver = new ResizeObserver(() => {
    if (props.knowledgeDrawer) {
      refreshDrawerLayout()
      return
    }
    if (resizeTimer) clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      const width = scroll.value?.clientWidth || 0
      if (!width) return
      const next = pageWidth(width)
      if (next === fitWidth.value) return
      fitWidth.value = next
      void nextTick(syncVisibleWindow)
    }, 150)
  })
  if (scroll.value) resizeObserver.observe(scroll.value)
  if (props.knowledgeDrawer && controlsRef.value) resizeObserver.observe(controlsRef.value)
  for (const block of props.readingBlocks ?? []) resizeObserver.observe(block)
  if (boundScrollRoot) resizeObserver.observe(boundScrollRoot)
})
onBeforeUnmount(() => {
  emit('scroll-target', null)
  bindViewport(null)
  dispose()
  resizeObserver?.disconnect()
})
</script>

<template>
  <div class="pdf-range-preview" :class="{ 'is-flow': isFlow }">
    <div ref="controlsRef" class="pdf-controls" role="group" aria-label="PDF 翻页和缩放">
      <button type="button" :disabled="!pdf || pageNumber <= 1" @click="goToPage(pageNumber - 1)">上一页</button>
      <form @submit.prevent="goToPage(pageInput)"><label>第 <input v-model.number="pageInput" type="number" min="1" :max="pageCount || 1" :disabled="!pdf" aria-label="页码" /> / {{ pageCount || '—' }} 页</label></form>
      <button type="button" :disabled="!pdf || pageNumber >= pageCount" @click="goToPage(pageNumber + 1)">下一页</button>
      <button type="button" :disabled="!pdf || zoom <= .5" aria-label="缩小" @click="changeZoom(zoom - .25)">−</button>
      <span>{{ Math.round(zoom * 100) }}%</span>
      <button type="button" :disabled="!pdf || zoom >= 2" aria-label="放大" @click="changeZoom(zoom + .25)">+</button>
      <button type="button" :disabled="!pdf" @click="changeZoom(1)">适合宽度</button>
    </div>
    <p v-if="busy" class="pdf-message" role="status">正在优先加载首页… <span v-if="receivedKB">已读取 {{ receivedKB }} KB</span></p>
    <div v-if="error" class="pdf-message" role="alert"><p>{{ error }}</p><button type="button" @click="load()">重试</button></div>
    <div ref="scroll" class="pdf-scroll" tabindex="0" :aria-label="fileName + ' PDF 连续阅读'" @scroll.passive="onScroll">
      <div v-for="page in pageCount" :key="page" :ref="value => pageElement(page, value)" :data-page="page"
        class="pdf-page-slot" :style="{ width: fitWidth * zoom + 'px', height: (ratios[page] || firstRatio) * fitWidth * zoom + 'px' }">
        <template v-if="pdf && wanted.has(page)">
          <PdfPageCanvas :key="page + ':' + fitWidth + ':' + zoom + ':' + (retries[page] || 0)"
            :pdf="pdf" :page="page" :width="fitWidth" :zoom="zoom" :enqueue="enqueue" :priority="page === pageNumber ? 0 : 1"
            @size="height => pageSize(page, height)" @ready="pageReady(page)" @failure="message => pageFailure(page, message)" />
          <button v-if="failures[page]" class="page-retry" type="button" @click="retries[page] = (retries[page] || 0) + 1; delete failures[page]">重试此页</button>
        </template>
        <p v-else class="page-placeholder">第 {{ page }} 页 · 滚动到此处加载</p>
      </div>
      <div v-if="props.knowledgeDrawer && pageCount > 0" class="pdf-bottom-spacer" :style="{ height: bottomSpacerHeight + 'px' }" aria-hidden="true" />
    </div>
  </div>
</template>

<style scoped>
.pdf-range-preview { display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; }
.pdf-range-preview.is-flow { height: auto; }
.pdf-range-preview.is-flow .pdf-controls { position: sticky; top: var(--preview-sticky-top, 0px); z-index: 1; background: var(--wb-surface-panel); }
.pdf-range-preview.is-flow .pdf-scroll { flex: none; overflow-x: auto; overflow-y: visible; }
.pdf-bottom-spacer { width: 100%; pointer-events: none; }
.pdf-controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; padding: 8px; font-variant-numeric: tabular-nums; border-bottom: 1px solid var(--wb-border-default); }
.pdf-controls form { margin: 0; } .pdf-controls input { width: 52px; }
button, input { min-height: 32px; padding: 4px 8px; border: 1px solid var(--wb-border-default); border-radius: var(--wb-radius-sm); font: inherit; font-size: var(--wb-text-md); background: var(--wb-surface-panel); color: var(--wb-text-primary); box-sizing: border-box; }
button { cursor: pointer; -webkit-tap-highlight-color: transparent; }
@media (hover: hover) { button:hover:not(:disabled) { border-color: var(--wb-color-primary); } }
button:disabled { cursor: not-allowed; opacity: .5; }
button:focus-visible, input:focus-visible, .pdf-scroll:focus-visible { outline: 2px solid var(--wb-color-primary); outline-offset: -2px; }
.pdf-message { padding: 12px; text-align: center; margin: 0; color: var(--wb-text-secondary); } .pdf-message span { margin-left: 8px; }
.pdf-scroll { position: relative; flex: 1; min-height: 0; overflow: auto; padding: 16px; background: var(--wb-surface-secondary); }
.pdf-page-slot { position: relative; margin: 0 auto 16px; background: white; overflow-anchor: auto; }
.page-placeholder { margin: 0; padding: 24px; text-align: center; color: var(--wb-text-secondary); }
.page-retry { position: absolute; top: 56px; left: 16px; }
</style>
