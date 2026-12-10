const targets = new Map<Element, (visible: boolean) => void>()
let observer: IntersectionObserver | undefined

export function observeDocumentCardImage(element: Element, onVisibility: (visible: boolean) => void) {
  if (typeof IntersectionObserver === 'undefined') return
  const current = observer ??= new IntersectionObserver((entries, source) => {
    if (observer !== source) return
    for (const { target, isIntersecting } of entries) targets.get(target)?.(isIntersecting)
  }, { scrollMargin: '160px 0px' })

  targets.set(element, onVisibility)
  current.observe(element)
  return () => {
    targets.delete(element)
    current.unobserve(element)
    if (targets.size === 0) {
      current.disconnect()
      observer = undefined
    }
  }
}
