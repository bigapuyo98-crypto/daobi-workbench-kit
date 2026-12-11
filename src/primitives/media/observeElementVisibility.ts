const targets = new Map<Element, Set<(visible: boolean) => void>>()
let observer: IntersectionObserver | undefined

export function observeElementVisibility(element: Element, onVisibility: (visible: boolean) => void) {
  if (typeof IntersectionObserver === 'undefined') return
  const current = observer ??= new IntersectionObserver((entries, source) => {
    if (observer !== source) return
    for (const { target, isIntersecting } of entries) {
      targets.get(target)?.forEach(notify => notify(isIntersecting))
    }
  }, { scrollMargin: '160px 0px' })

  const notify = (visible: boolean) => onVisibility(visible)
  let listeners = targets.get(element)
  if (!listeners) {
    listeners = new Set()
    targets.set(element, listeners)
    current.observe(element)
  }
  const registered = listeners
  registered.add(notify)
  return () => {
    if (!registered.delete(notify) || registered.size) return
    targets.delete(element)
    current.unobserve(element)
    if (targets.size === 0) {
      current.disconnect()
      observer = undefined
    }
  }
}
