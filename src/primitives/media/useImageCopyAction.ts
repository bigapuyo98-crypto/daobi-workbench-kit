import { computed, onScopeDispose, ref } from 'vue'
import { copyImageBlobToClipboard } from './copyImageToClipboard'
import { sharedMediaPool, type ReadMediaResource } from './mediaPool'

export type ImageCopyState = 'idle' | 'copying' | 'copied'
export type ImageCopyLabels = Record<ImageCopyState, string>

export interface ImageCopyOptions {
  scope: () => AbortSignal | null | undefined
  read: ReadMediaResource
  labels?: Partial<ImageCopyLabels>
}

const COPIED_RESET_MS = 2000
const COPY_LABELS: ImageCopyLabels = { idle: '复制图片', copying: '复制中…', copied: '已复制图片' }

export function useImageCopyAction({ scope, read, labels }: ImageCopyOptions) {
  const state = ref<ImageCopyState>('idle')
  const error = ref('')
  const label = computed(() => labels?.[state.value] ?? COPY_LABELS[state.value])
  let current: { scope: AbortSignal; controller: AbortController } | undefined
  let resetTimer: ReturnType<typeof setTimeout> | undefined

  function reset() {
    clearTimeout(resetTimer)
    resetTimer = undefined
    current?.scope.removeEventListener('abort', reset)
    current?.controller.abort()
    current = undefined
    state.value = 'idle'
    error.value = ''
  }

  async function copy(key: string, preferOriginal = false) {
    if (state.value === 'copying') return
    reset()
    const access = scope()
    if (!access || access.aborted) {
      error.value = '图片暂不可用'
      return
    }
    const controller = new AbortController()
    const operation = { scope: access, controller }
    current = operation
    access.addEventListener('abort', reset, { once: true })
    state.value = 'copying'

    const variant = preferOriginal ? 'original' : 'preview'
    const cached = sharedMediaPool.peekBlob(access, key, 'original') ?? sharedMediaPool.peekBlob(access, key, variant)
    const source = cached?.blob ?? (() => sharedMediaPool.loadBlob(access, key, {
      variant, priority: 'high', signal: controller.signal, read,
    }).then(resource => resource.blob))

    try {
      await copyImageBlobToClipboard(source)
      if (current !== operation) return
      state.value = 'copied'
      resetTimer = setTimeout(reset, COPIED_RESET_MS)
    } catch (caught) {
      if (current !== operation) return
      reset()
      error.value = caught instanceof Error && caught.message ? caught.message : '复制图片失败，请重试或右键图片复制'
    }
  }

  onScopeDispose(reset, true)
  return { state, label, error, copy, reset }
}
