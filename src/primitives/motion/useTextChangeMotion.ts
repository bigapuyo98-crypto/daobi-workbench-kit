import { onScopeDispose, watch, type Ref } from 'vue'

export function useTextChangeMotion(
  element: Ref<HTMLElement | null>,
  key: () => string | number | undefined,
  text: () => string,
): void {
  let animation: Animation | undefined

  watch([key, text], ([currentKey, currentText], [previousKey, previousText]) => {
    animation?.cancel()
    animation = undefined

    const trimmedText = currentText.trim()
    if (currentKey === undefined || currentKey === '' || currentKey !== previousKey) return
    if (!trimmedText || trimmedText === previousText.trim()) return
    if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    animation = element.value?.animate?.(
      [
        { opacity: 0, transform: 'translateY(5px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    )
  }, { flush: 'post' })

  onScopeDispose(() => animation?.cancel())
}
