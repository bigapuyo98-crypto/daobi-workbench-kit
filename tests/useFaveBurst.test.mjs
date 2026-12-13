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

test('七颗火花从正上方等角发散，保留按钮前景色并由共享面板令牌调和', () => {
  const { sparks } = createFaveBurstPlan()
  assert.equal(sparks.length, 7)
  assert.deepEqual(sparks.map(({ dx, dy }) => [dx, dy]), [
    [0, -20], [15.64, -12.47], [19.5, 4.45], [8.68, 18.02], [-8.68, 18.02], [-19.5, 4.45], [-15.64, -12.47],
  ])
  assert.equal(sparks[0].color, 'currentColor')
  assert.match(sparks[1].color, /currentColor.*var\(--wb-surface-panel\)/)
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

test('连续触发与旧回执只清理自己的动效，不影响另一按钮和外部动画', async () => {
  const burst = controller()
  const first = element()
  const second = element()
  const external = first.animate([], {})
  const old = burst.playSelect(first)
  const layer = first.children[0]
  const other = burst.playSelect(second)
  const current = burst.playSelect(first)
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

test('减少动效、无宿主或无动画能力时选中与撤销都不播放', t => {
  assert.equal(isReducedMotionPreferred(), false)
  globalThis.window = {}
  t.after(() => { delete globalThis.window })
  assert.equal(isReducedMotionPreferred(), false)
  const burst = createFaveBurstController()
  for (const target of [undefined, null, {}]) {
    assert.equal(burst.playSelect(target).started, false)
    assert.equal(burst.playDeselect(target).started, false)
  }
  window.matchMedia = query => ({ matches: query === '(prefers-reduced-motion: reduce)' })
  assert.equal(isReducedMotionPreferred(), true)
  const host = element()
  assert.equal(burst.playSelect(host).started, false)
  assert.equal(burst.playDeselect(host).started, false)
  assert.equal(host.children.length, 0)
  assert.equal(host.animations.length, 0)
})

test('作用域销毁时释放零尺寸和无测量能力的按钮，即使粒子不支持动画', async () => {
  const scope = effectScope()
  const burst = scope.run(() => useFaveBurst({ createElement: () => ({ ...element(), animate: undefined }) }))
  const first = element(0, 0)
  const second = element()
  delete second.getBoundingClientRect
  const runs = [burst.playSelect(first), burst.playSelect(second)]
  assert.deepEqual([first.children.length, second.children.length], [1, 1])
  scope.stop()
  await Promise.all(runs.map(run => run.done))
  assert.deepEqual([first.children.length, second.children.length], [0, 0])
})
