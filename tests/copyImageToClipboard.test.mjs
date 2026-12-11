import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope } from 'vue'
import * as kit from '../dist/index.js'

const png = new Blob(['PNG'], { type: 'image/png' })
const jpeg = new Blob(['JPEG'], { type: 'image/jpeg' })

class ClipboardItemStub {
  constructor(items) { this.items = items }
}

test('已缓存 PNG 同步直通，异步来源保持 writeInvokedBeforeResolve === true', async () => {
  assert.equal(typeof kit.copyImageBlobToClipboard, 'function')
  const written = []
  const env = { ClipboardItem: ClipboardItemStub, write: async ([item]) => { written.push(item.items['image/png']) } }
  const cached = kit.copyImageBlobToClipboard(png, env)
  assert.equal(written[0], png)
  await cached
  let release
  const pending = new Promise(resolve => { release = resolve })
  let conversions = 0
  const copying = kit.copyImageBlobToClipboard(() => pending, { ...env, convertToPng: async blob => {
    assert.equal(blob, jpeg)
    conversions++
    return png
  } })
  const writeInvokedBeforeResolve = written[1] instanceof Promise
  assert.equal(writeInvokedBeforeResolve, true)
  release(jpeg)
  await copying
  assert.equal(await written[1], png)
  assert.equal(conversions, 1)
})

test('旧版 ClipboardItem 的 TypeError 等待 PNG 后按已解析 Blob 写入', async () => {
  let attempts = 0
  let written
  class StrictClipboardItem extends ClipboardItemStub {
    constructor(items) {
      attempts++
      if (!(items['image/png'] instanceof Blob)) throw new TypeError('Promise not supported')
      super(items)
    }
  }
  await kit.copyImageBlobToClipboard(jpeg, {
    ClipboardItem: StrictClipboardItem, convertToPng: async () => png,
    write: async ([item]) => { written = item.items['image/png'] },
  })
  assert.equal(attempts, 2)
  assert.equal(written, png)
})

test('复制优先取同步 Blob，未命中先写剪贴板再惰性读取，离屏不影响复制', async t => {
  const lifecycle = effectScope()
  const identity = new AbortController()
  const { signal: scope } = identity
  t.after(() => { lifecycle.stop(); identity.abort() })
  const original = { blob: png, variant: 'original', cropped: false }
  const writes = []
  const copyTarget = {
    write: async ([item]) => {
      writes.push(item.items['image/png'])
      assert.equal(await writes.at(-1), png)
    },
  }
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const item = Object.getOwnPropertyDescriptor(globalThis, 'ClipboardItem')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: copyTarget })
  Object.defineProperty(globalThis, 'ClipboardItem', { configurable: true, value: ClipboardItemStub })
  t.after(() => {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
    else delete navigator.clipboard
    if (item) Object.defineProperty(globalThis, 'ClipboardItem', item)
    else delete globalThis.ClipboardItem
  })
  let finish
  const reads = []
  const read = (key, variant) => {
    reads.push([key, variant])
    return new Promise(resolve => { finish = resolve })
  }
  const copy = lifecycle.run(() => kit.useImageCopyAction({ scope: () => scope, read, labels: { copied: '已复制' } }))
  assert.equal(copy.label.value, '复制图片')
  await kit.sharedMediaPool.loadBlob(scope, 'cached', { read: async () => original })
  const cached = copy.copy('cached')
  assert.equal(writes[0], png)
  await cached
  assert.deepEqual(reads, [])
  assert.equal(copy.label.value, '已复制')

  const pending = copy.copy('uncached')
  assert.ok(writes[1] instanceof Promise)
  assert.deepEqual(reads, [])
  await Promise.resolve()
  const card = kit.sharedMediaPool.retainUrl(scope, 'uncached', { variant: 'preview', read, onUpdate() {} })
  card.release()
  assert.deepEqual(reads, [['uncached', 'preview']])
  finish({ ...original, variant: 'preview' })
  await pending
  assert.equal(copy.error.value, '')
  assert.equal(copy.state.value, 'copied')
})
