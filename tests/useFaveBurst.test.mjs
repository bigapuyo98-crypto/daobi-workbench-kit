import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope } from 'vue'
import {
  createFaveBurstController, createFaveBurstPlan, isReducedMotionPreferred, useFaveBurst,
} from '../src/primitives/motion/useFaveBurst.ts'

function element(width = 16, height = 16) {
  const children = []
  const animations = []
  return {
    style: {}, children, animations, attrs: {},
    setAttribute(key, value) { this.attrs[key] = value },
    getBoundingClientRect: () => ({ width, height }),
    appendChild(child) {
      children.push(child)
      child.remove = () => children.splice(children.indexOf(child), 1)
    },
    animate(frames, options) {
      const { promise, resolve } = Promise.withResolvers()
      const animation = {
        frames, options, finished: promise, finish: resolve, cancellations: 0,
        cancel() { this.cancellations++; resolve() },
      }
      animations.push(animation)
      return animation
    },
  }
}
const controller = () => createFaveBurstController({ createElement: () => element() })

function replaceGlobal(t, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, name, original)
    else delete globalThis[name]
  })
}

test('七颗火花从正上方等角发散，保留按钮前景色并由共享面板令牌调和', () => {
  const { sparks } = createFaveBurstPlan()
  assert.equal(sparks.length, 7)
  assert.deepEqual(sparks.map(({ dx, dy }) => [dx, dy]), [
    [0, -20], [15.64, -12.47], [19.5, 4.45], [8.68, 18.02], [-8.68, 18.02], [-19.5, 4.45], [-15.64, -12.47],
  ])
  const mixed = 'color-mix(in srgb, currentColor 80%, var(--wb-surface-panel))'
  assert.deepEqual(sparks.map(spark => spark.color), [
    'currentColor', mixed, 'currentColor', mixed, 'currentColor', mixed, 'currentColor',
  ])
  for (const { dx, dy } of sparks) assert.ok(Math.abs(Math.hypot(dx, dy) - 20) < 0.05)
  assert.deepEqual(createFaveBurstPlan({ preset: { sparkCount: 0 } }).sparks, [])
  assert.deepEqual(createFaveBurstPlan({ preset: { sparkCount: 1 } }).sparks, [
    { dx: 0, dy: -20, size: 4, color: 'currentColor' },
  ])
  const small = createFaveBurstPlan({ iconRadius: 0, preset: { sparkCount: 4, sparkSize: 3, sparkColors: ['a', 'b'] } })
  assert.deepEqual(small.sparks.map(s => [s.dx || 0, s.dy || 0, s.size, s.color]), [
    [0, -14, 3, 'a'], [14, 0, 3, 'b'], [0, 14, 3, 'a'], [-14, 0, 3, 'b'],
  ])
})
test('首粒子按图标短边确定终点，零尺寸或无法测量时按默认尺寸计算', async () => {
  const unmeasured = element()
  delete unmeasured.getBoundingClientRect
  const burst = controller()
  for (const [icon, endY] of [
    [element(20, 24), -25], [element(24, 20), -25],
    [element(0, 24), -20], [element(24, 0), -20], [unmeasured, -20],
  ]) {
    const host = element()
    const run = burst.playSelect(host, icon)
    const dots = host.children[0].children
    try {
      const endpoint = dots[0].animations[0].frames.at(-1)
      assert.equal(endpoint.transform, `translate3d(0px, ${endY}px, 0) scale(0)`)
    } finally {
      run.cancel()
      await run.done
    }
    assert.equal(host.children.length, 0)
    assert.ok([icon, ...dots].every(node => node.animations[0].cancellations === 1))
  }
})

test('图标与非首粒子按独立关键帧播放，最后一个动画结束才回收', async () => {
  const host = element()
  const icon = element(24, 16)
  const run = controller().playSelect(host, icon)
  assert.equal(run.started, true)
  assert.equal(host.children.length, 1)
  assert.equal(icon.animations.length, 1)
  const [overlay] = host.children
  assert.equal(overlay.attrs['aria-hidden'], 'true')
  assert.equal(overlay.style.pointerEvents, 'none')
  assert.deepEqual(overlay.children.map(child => child.className), Array(7).fill('fave-burst-spark'))
  const bounce = icon.animations[0]
  assert.equal(bounce.options.duration, 480)
  assert.equal(bounce.options.fill, 'none')
  assert.deepEqual(bounce.frames.map(({ offset, transform }) => [offset, transform]), [
    [0, 'scale(1)'], [0.15, 'scale(0.75)'], [0.45, 'scale(1.38)'], [0.75, 'scale(1.12)'], [1, 'scale(1)'],
  ])
  const dot = overlay.children[1]
  const spark = dot.animations[0]
  assert.deepEqual([dot.style.left, dot.style.top, dot.style.width, dot.style.height], ['-2px', '-2px', '4px', '4px'])
  assert.equal(spark.options.duration, 640)
  assert.equal(spark.options.delay, 36)
  assert.deepEqual(spark.frames.map(({ offset, opacity, transform }) => [offset, opacity, transform]), [
    [0, 0, 'translate3d(0, 0, 0) scale(0)'],
    [0.22, 1, 'translate3d(7.04px, -5.61px, 0) scale(1.2)'],
    [0.55, 0.95, 'translate3d(12.82px, -10.23px, 0) scale(1)'],
    [0.82, 0.4, 'translate3d(15.64px, -12.47px, 0) scale(0.45)'],
    [1, 0, 'translate3d(15.64px, -12.47px, 0) scale(0)'],
  ])
  const animations = [bounce, ...overlay.children.map(child => child.animations[0])]
  for (const animation of animations) if (animation !== spark) animation.finish()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(host.children.length, 1)
  spark.finish()
  await run.done
  assert.equal(host.children.length, 0)
  assert.ok(animations.every(animation => animation.cancellations === 1))
})

test('空容器触发不能覆盖图标原有映射，撤销时清掉原层并只播放回弹', async () => {
  const host = element()
  const icon = element()
  const burst = controller()
  const selection = burst.playSelect(host, icon)
  assert.equal(burst.playSelect(null, icon).started, false)
  assert.equal(host.children.length, 1)
  const recoil = burst.playDeselect(icon)
  assert.equal(host.children.length, 0)
  assert.equal(recoil.started, true)
  assert.equal(icon.animations[0].cancellations, 1)
  const last = icon.animations.at(-1)
  assert.equal(last.options.duration, 350)
  assert.deepEqual(last.frames.map(({ offset, transform }) => [offset, transform]), [
    [0, 'scale(1)'], [0.15, 'scale(1.08)'], [0.45, 'scale(0.75)'], [0.75, 'scale(0.92)'], [1, 'scale(1)'],
  ])
  burst.cancelAll()
  await Promise.all([selection.done, recoil.done])
  assert.equal(last.cancellations, 1)
})

test('图标为空时由宿主弹跳，显式宿主优先于图标上一次的宿主', async () => {
  const burst = controller()
  const host = element()
  const previous = element()
  const glyph = element()
  const first = burst.playSelect(previous, glyph)
  const fallback = burst.playSelect(host, null)
  assert.equal(fallback.started, true)
  assert.equal(host.children.length, 1)
  assert.equal(host.animations.length, 1)
  const recoil = burst.playDeselect(glyph, host)
  assert.equal(host.children.length, 0)
  assert.equal(previous.children.length, 1)
  assert.equal(glyph.animations.at(-1).options.duration, 350)
  burst.cancelAll()
  await Promise.all([first.done, fallback.done, recoil.done])
})

test('连续触发与旧回执只清理自己的动效，不影响另一按钮和外部动画', async () => {
  const burst = controller()
  const first = element()
  const second = element()
  const external = first.animate([], {})
  const old = burst.playSelect(first)
  const layer = first.children[0]
  const other = burst.playSelect(second)
  const current = burst.playSelect(first)
  assert.equal(first.children.length, 1)
  assert.notEqual(first.children[0], layer)
  assert.equal(first.animations[1].cancellations, 1)
  assert.ok(layer.children.every(dot => dot.animations[0].cancellations === 1))
  old.cancel()
  await old.done
  assert.equal(first.animations[1].cancellations, 1)
  assert.equal(first.children.length, 1)
  assert.notEqual(first.children[0], layer)
  current.cancel()
  await current.done
  assert.equal(external.cancellations, 0)
  assert.equal(first.children.length, 0)
  assert.equal(second.children.length, 1)
  burst.cancelAll()
  await other.done
  assert.equal(second.children.length, 0)
  assert.equal(second.animations[0].cancellations, 1)
})

test('减少动效、无宿主或无动画能力时选中与撤销都不播放', async t => {
  assert.equal(isReducedMotionPreferred(), false)
  replaceGlobal(t, 'window', {})
  assert.equal(isReducedMotionPreferred(), false)
  const burst = createFaveBurstController()
  for (const target of [undefined, null, {}]) {
    const selectRun = burst.playSelect(target)
    const deselectRun = burst.playDeselect(target)
    assert.equal(selectRun.started, false)
    assert.equal(deselectRun.started, false)
    selectRun.cancel()
    deselectRun.cancel()
    await Promise.all([selectRun.done, deselectRun.done])
  }
  window.matchMedia = query => ({ matches: query === '(prefers-reduced-motion: reduce)' })
  assert.equal(isReducedMotionPreferred(), true)
  const host = element()
  const glyph = element()
  const selection = burst.playSelect(host, glyph)
  const recoil = burst.playDeselect(glyph)
  assert.equal(selection.started, false)
  assert.equal(recoil.started, false)
  await Promise.all([selection.done, recoil.done])
  assert.equal(host.children.length, 0)
  assert.equal(host.animations.length, 0)
  assert.equal(glyph.animations.length, 0)
})

test('工厂的额外参数不能改变默认火花数量或覆盖播放时的减少动效偏好', t => {
  let reduced = false
  replaceGlobal(t, 'window', { matchMedia: () => ({ matches: reduced }) })
  const burst = createFaveBurstController({
    createElement: () => element(),
    preset: { sparkCount: 1 },
    prefersReducedMotion: () => false,
  })
  t.after(burst.cancelAll)
  const host = element()
  burst.playSelect(host)
  const count = host.children[0].children.length
  reduced = true
  const recoil = burst.playDeselect(host)
  assert.deepEqual([count, recoil.started], [7, false])
})

test('即使 JavaScript 传入多余参数，也不能覆盖用户的减少动效偏好', t => {
  const scope = effectScope()
  replaceGlobal(t, 'window', { matchMedia: () => ({ matches: true }) })
  t.after(() => scope.stop())
  const burst = scope.run(() => useFaveBurst({ prefersReducedMotion: () => false }))
  const glyph = element()
  assert.equal(burst.playDeselect(glyph).started, false)
  assert.equal(glyph.animations.length, 0)
})

test('作用域销毁时释放零尺寸和无测量能力的按钮，即使粒子不支持动画', async t => {
  replaceGlobal(t, 'document', { createElement: () => ({ ...element(), animate: undefined }) })
  const scope = effectScope()
  const burst = scope.run(() => useFaveBurst())
  const first = element(0, 0)
  const second = element()
  delete second.getBoundingClientRect
  const runs = [burst.playSelect(first), burst.playSelect(second)]
  try {
    assert.deepEqual([first.children.length, second.children.length], [1, 1])
    for (const host of [first, second]) {
      const dots = host.children[0].children
      assert.equal(dots.length, 7)
      assert.ok(dots.every(dot => dot.animate === undefined && dot.animations.length === 0))
    }
  } finally {
    scope.stop()
  }
  await Promise.all(runs.map(run => run.done))
  assert.deepEqual([first.children.length, second.children.length], [0, 0])
  assert.deepEqual([first, second].map(host => host.animations[0].cancellations), [1, 1])
})
