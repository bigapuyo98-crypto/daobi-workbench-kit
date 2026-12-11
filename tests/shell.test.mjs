import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createSSRApp, effectScope, h, nextTick, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import * as kit from '../dist/index.js'

test('公开弹窗壳在 SSR 下无需 i18n 或全局组件，缩放手柄保留 ARIA 契约', async () => {
  const { PanelResizeHandle, SettingsModalShell, useModalShell } = kit
  for (const primitive of [PanelResizeHandle, SettingsModalShell, useModalShell]) {
    assert.ok(primitive, '已构建的入口须公开共享壳原语')
  }
  const context = {}
  const html = await renderToString(createSSRApp({
    setup() {
      const shell = useModalShell({ visible: () => true, close: () => {} })
      assert.equal(shell.isDirty(), false)
      return () => [
        h(PanelResizeHandle, { edge: 'left', label: '调整宽度', value: 240, min: 180, max: 360 }),
        h(SettingsModalShell, { visible: true, title: '设置', loading: true, labels: { close: '退出' } }),
      ]
    },
  }), context)
  assert.match(html, /role="separator"[^>]*aria-valuenow="240"[^>]*aria-valuemin="180"[^>]*aria-valuemax="360"/)
  assert.match(context.teleports.body, /class="t-loading/)
  assert.match(context.teleports.body, /role="status" aria-label="加载中\.\.\."/)
  assert.match(context.teleports.body, /aria-label="退出"/)
  assert.match(readFileSync(new URL('../dist/style.css', import.meta.url), 'utf8'), /\.settings-modal-shell\s+\.settings-modal\{/)
})

test('同一文本标识的非空变更才播放，切换标识和离开作用域时取消动画', async t => {
  assert.equal(typeof kit.useTextChangeMotion, 'function')
  let reducedMotion = false
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: reducedMotion }) },
  })
  t.after(() => { delete globalThis.window })
  const scope = effectScope()
  t.after(() => scope.stop())
  const cancel = t.mock.fn()
  const animate = t.mock.fn(() => ({ cancel }))
  const element = ref({ animate })
  const key = ref(0)
  const value = ref('初始')
  scope.run(() => kit.useTextChangeMotion(element, () => key.value, () => value.value))
  assert.equal(animate.mock.callCount(), 0)
  value.value = '变更'
  await nextTick()
  assert.equal(animate.mock.callCount(), 1)
  assert.deepEqual(animate.mock.calls[0].arguments, [
    [{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'translateY(0)' }],
    { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  ])

  key.value = 1
  value.value = '切换'
  await nextTick()
  assert.equal(cancel.mock.callCount(), 1)
  assert.equal(animate.mock.callCount(), 1)
  value.value = ' 切换 '
  await nextTick()
  value.value = ' '
  await nextTick()
  reducedMotion = true
  value.value = '减少动效'
  await nextTick()
  assert.equal(animate.mock.callCount(), 1)
  reducedMotion = false
  value.value = '结束'
  await nextTick()
  assert.equal(animate.mock.callCount(), 2)
  scope.stop()
  assert.equal(cancel.mock.callCount(), 2)
})
