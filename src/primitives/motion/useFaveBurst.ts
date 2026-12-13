import { onScopeDispose } from 'vue'

export interface FaveBurstPreset {
  sparkCount: number
  sparkSize: number
  sparkColors: readonly string[]
  durationMs: number
  sparkDelayMs: number
  sparkRadiusMultiplier: number
}

export interface FaveSparkSpec {
  dx: number
  dy: number
  color: string
  size: number
}

export interface FaveBurstPlan {
  sparks: FaveSparkSpec[]
}

export interface FaveBurstRun {
  started: boolean
  done: Promise<void>
  cancel: () => void
}

export const LIKE_BURST_PRESET: FaveBurstPreset = {
  sparkCount: 7,
  sparkSize: 4,
  sparkColors: ['currentColor', 'color-mix(in srgb, currentColor 80%, var(--wb-surface-panel))'],
  durationMs: 800,
  sparkDelayMs: 36,
  sparkRadiusMultiplier: 2.5,
}

export function isReducedMotionPreferred(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function createFaveBurstPlan(options: {
  iconRadius?: number
  preset?: Partial<FaveBurstPreset>
} = {}): FaveBurstPlan {
  const preset: FaveBurstPreset = { ...LIKE_BURST_PRESET, ...options.preset }
  const iconRadius = Math.max(options.iconRadius ?? 8, 4)
  const sparkRadius = iconRadius + Math.max(iconRadius * (preset.sparkRadiusMultiplier - 1), 10)

  const sparks: FaveSparkSpec[] = []
  for (let i = 0; i < preset.sparkCount; i++) {
    const angle = (Math.PI * 2 / preset.sparkCount) * i - Math.PI / 2
    sparks.push({
      dx: Number((Math.cos(angle) * sparkRadius).toFixed(2)),
      dy: Number((Math.sin(angle) * sparkRadius).toFixed(2)),
      color: preset.sparkColors[i % preset.sparkColors.length],
      size: preset.sparkSize,
    })
  }

  return { sparks }
}

const skipped: FaveBurstRun = { started: false, done: Promise.resolve(), cancel() {} }

type CreateElement = (tag: string) => HTMLElement
type BurstEffects = { animations: Animation[]; overlay?: HTMLElement }

function measureIconRadius(icon: HTMLElement): number {
  const rect = icon.getBoundingClientRect?.()
  return Math.max(Math.min(rect?.width || 16, rect?.height || 16) / 2, 6)
}

function animateSpark(overlay: HTMLElement, spark: FaveSparkSpec, createEl: CreateElement) {
  const dot = createEl('span')
  dot.className = 'fave-burst-spark'
  dot.setAttribute('aria-hidden', 'true')
  dot.style.position = 'absolute'
  dot.style.left = `${-spark.size / 2}px`
  dot.style.top = `${-spark.size / 2}px`
  dot.style.width = `${spark.size}px`
  dot.style.height = `${spark.size}px`
  dot.style.borderRadius = '9999px'
  dot.style.backgroundColor = spark.color
  dot.style.pointerEvents = 'none'
  overlay.appendChild(dot)
  if (typeof dot.animate !== 'function') return
  return dot.animate(
    [
      { transform: 'translate3d(0, 0, 0) scale(0)', opacity: 0, offset: 0 },
      { transform: `translate3d(${(spark.dx * 0.45).toFixed(2)}px, ${(spark.dy * 0.45).toFixed(2)}px, 0) scale(1.2)`, opacity: 1, offset: 0.22 },
      { transform: `translate3d(${(spark.dx * 0.82).toFixed(2)}px, ${(spark.dy * 0.82).toFixed(2)}px, 0) scale(1)`, opacity: 0.95, offset: 0.55 },
      { transform: `translate3d(${spark.dx}px, ${spark.dy}px, 0) scale(0.45)`, opacity: 0.4, offset: 0.82 },
      { transform: `translate3d(${spark.dx}px, ${spark.dy}px, 0) scale(0)`, opacity: 0, offset: 1 },
    ],
    {
      duration: Math.round(LIKE_BURST_PRESET.durationMs * 0.8),
      delay: LIKE_BURST_PRESET.sparkDelayMs,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      fill: 'none',
    },
  )
}

function animateSelection(icon: HTMLElement, createEl: CreateElement): BurstEffects {
  const plan = createFaveBurstPlan({ iconRadius: measureIconRadius(icon) })
  const overlay = createEl('span')
  overlay.className = 'fave-burst-layer'
  overlay.setAttribute('aria-hidden', 'true')
  overlay.style.position = 'absolute'
  overlay.style.left = '50%'
  overlay.style.top = '50%'
  overlay.style.width = '0'
  overlay.style.height = '0'
  overlay.style.overflow = 'visible'
  overlay.style.pointerEvents = 'none'

  const animations = [icon.animate(
    [
      { transform: 'scale(1)', offset: 0 },
      { transform: 'scale(0.75)', offset: 0.15 },
      { transform: 'scale(1.38)', offset: 0.45 },
      { transform: 'scale(1.12)', offset: 0.75 },
      { transform: 'scale(1)', offset: 1 },
    ],
    {
      duration: Math.round(LIKE_BURST_PRESET.durationMs * 0.6),
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'none',
    },
  )]
  for (const spark of plan.sparks) {
    const animation = animateSpark(overlay, spark, createEl)
    if (animation) animations.push(animation)
  }
  return { animations, overlay }
}

function animateRecoil(icon: HTMLElement): Animation {
  return icon.animate(
    [
      { transform: 'scale(1)', offset: 0 },
      { transform: 'scale(1.08)', offset: 0.15 },
      { transform: 'scale(0.75)', offset: 0.45 },
      { transform: 'scale(0.92)', offset: 0.75 },
      { transform: 'scale(1)', offset: 1 },
    ],
    {
      duration: 350,
      easing: 'ease-in-out',
      fill: 'none',
    },
  )
}

function trackBurst(active: Map<HTMLElement, () => void>, container: HTMLElement, { animations, overlay }: BurstEffects): FaveBurstRun {
  if (overlay) container.appendChild(overlay)
  function cancel() {
    if (active.get(container) !== cancel) return
    active.delete(container)
    overlay?.remove()
    for (const animation of animations) animation.cancel()
  }
  active.set(container, cancel)
  const done = Promise.allSettled(animations.map(animation => animation.finished)).then(cancel)
  return { started: true, done, cancel }
}

type BurstTarget = HTMLElement | null | undefined

function createPlayback() {
  const active = new Map<HTMLElement, () => void>()
  function play(container: BurstTarget, icon: BurstTarget, animate: (icon: HTMLElement) => BurstEffects): FaveBurstRun {
    if (!container) return skipped
    active.get(container)?.()
    if (!icon || isReducedMotionPreferred() || typeof icon.animate !== 'function') return skipped
    return trackBurst(active, container, animate(icon))
  }
  function cancelAll() {
    for (const cancel of active.values()) cancel()
  }
  return { play, cancelAll }
}

export function createFaveBurstController({
  createElement = tag => document.createElement(tag),
}: { createElement?: CreateElement } = {}) {
  const { play, cancelAll } = createPlayback()
  const hostByGlyph = new WeakMap<HTMLElement, HTMLElement>()

  function playSelect(host: BurstTarget, glyph?: BurstTarget): FaveBurstRun {
    if (!host) return skipped
    const target = glyph || host
    hostByGlyph.set(target, host)
    return play(host, target, element => animateSelection(element, createElement))
  }

  function playDeselect(glyph: BurstTarget, host?: BurstTarget): FaveBurstRun {
    const target = host || (glyph && hostByGlyph.get(glyph)) || glyph
    return play(target, glyph, element => ({ animations: [animateRecoil(element)] }))
  }

  return { playSelect, playDeselect, cancelAll }
}

export function useFaveBurst() {
  const controller = createFaveBurstController()
  onScopeDispose(() => controller.cancelAll())
  return controller
}
