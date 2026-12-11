import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, nextTick, ref } from 'vue'
import { useProtectedImageRecovery } from '../dist/index.js'
import { startMediaTestBrowser } from './startMediaTestBrowser.mjs'

test('恢复组合函数在首次获得授权键与流式完成时触发', async t => {
  const lifecycle = effectScope()
  t.after(() => lifecycle.stop())
  const scopeKey = ref()
  const ready = ref(false)
  const calls = []
  lifecycle.run(() => useProtectedImageRecovery({
    scopeKey: () => scopeKey.value, ready: () => ready.value,
    recover: () => { calls.push([scopeKey.value, ready.value]) },
  }))
  await nextTick()
  assert.deepEqual(calls, [])
  scopeKey.value = 'saved'
  await nextTick()
  ready.value = true
  await nextTick()
  assert.deepEqual(calls, [['saved', false], ['saved', true]])
})

test('富文本水合与查看器租约', { timeout: 40_000 }, async t => {
  const page = await startMediaTestBrowser(t, '?rich-only')
  await page.waitForFunction(() => window.mediaKit)

  await t.test('重授权后在途失败有界补试 1 次，并按原位恢复单图段落', async () => {
    const result = await page.evaluate(async () => {
      const { hydrateProtectedMedia, clearProtectedMediaFailures, releaseProtectedMediaRoot } = window.mediaKit
      const scope = new AbortController().signal
      const root = document.createElement('div')
      root.innerHTML = '<p style="display:inline"><img src="provider://pending" style="display:block"></p>'
      const p = root.firstElementChild
      const img = p.firstElementChild
      const requests = []
      const resolve = () => ({ key: 'pending', read: () => new Promise((yes, no) => requests.push({ yes, no })) })
      const tick = () => new Promise(yes => setTimeout(yes, 0))
      const first = hydrateProtectedMedia(root, { scope, resolve })
      clearProtectedMediaFailures(scope)
      requests[0].no({ status: 403 })
      await tick()
      clearProtectedMediaFailures(scope)
      requests[1].no({ status: 404 })
      await first
      const afterRetry = [requests.length, p.style.display, img.style.display, p.firstElementChild === img]
      await hydrateProtectedMedia(root, { scope, resolve })
      const afterMissing = requests.length
      clearProtectedMediaFailures(scope)
      const recovery = hydrateProtectedMedia(root, { scope, resolve })
      requests[2].yes({ blob: new Blob(['png'], { type: 'image/png' }), variant: 'original', cropped: false })
      await recovery
      const restored = [p.style.display, img.style.display, img.getAttribute('src').startsWith('blob:'), img.dataset.authHydrated]
      releaseProtectedMediaRoot(root)
      return { afterRetry, afterMissing, restored }
    })
    assert.deepEqual(result, { afterRetry: [2, 'none', 'none', true], afterMissing: 2, restored: ['inline', 'block', true, '1'] })
  })

  await t.test('旧 requestKey 迟到响应丢弃，身份中止同步复位在屏节点', async () => {
    const result = await page.evaluate(async () => {
      const { hydrateProtectedMedia, sharedMediaPool } = window.mediaKit
      const controller = new AbortController()
      const next = new AbortController()
      const { signal: scope } = controller
      const root = document.createElement('div')
      document.body.append(root)
      root.innerHTML = '<img src="storage://backend/provider://one">'
      const img = root.firstElementChild
      let saved = false
      const requests = []
      const resolve = source => ({
        key: `${source}/${saved ? 'saved' : 'draft'}`,
        read: (_key, _variant, signal) => new Promise((yes, no) => requests.push({ yes, no, signal })),
      })
      const loaded = text => ({ blob: new Blob([text], { type: 'image/png' }), variant: 'original', cropped: false })
      const old = hydrateProtectedMedia(root, { scope, resolve })
      saved = true
      const current = hydrateProtectedMedia(root, { scope, resolve })
      const canceled = requests[0].signal.aborted
      requests[1].yes(loaded('saved'))
      await current
      const freshUrl = img.src
      requests[0].yes(loaded('draft'))
      await old
      root.insertAdjacentHTML('beforeend', '<img src="provider://two">')
      const more = hydrateProtectedMedia(root, { scope, resolve })
      requests[2].yes(loaded('second'))
      await more
      const result = [canceled, img.src === freshUrl, await fetch(freshUrl).then(r => r.text())]
      controller.abort()
      const reset = [...root.querySelectorAll('img')].every(el => el.src.startsWith('data:image/gif') && !el.hasAttribute('data-auth-hydrated'))
      const different = await sharedMediaPool.loadBlob(next.signal, 'storage://backend/provider://one/saved', { read: async () => loaded('next') })
      next.abort()
      root.remove()
      return [...result, reset, await different.blob.text()]
    })
    assert.deepEqual(result, [true, true, 'saved', true, 'next'])
  })

  await t.test('HTML 同步改写只复用当前活跃 URL，非栅格预览携带 scope 和独立租约', async () => {
    const result = await page.evaluate(async () => {
      const { hydrateProtectedMedia, releaseProtectedMediaRoot, rewriteProtectedMediaHtml, RESOURCE_PREVIEW_EVENT, sharedMediaPool } = window.mediaKit
      const controller = new AbortController()
      const { signal: scope } = controller
      const foreign = new AbortController().signal
      const markup = '<img alt="材料 &amp; 附件" src="storage://store/provider://download">'
      const resolveKey = source => `key:${source}`
      const resolve = source => ({ key: resolveKey(source), read: async () => ({
        blob: new Blob(['document'], { type: 'application/pdf' }), variant: 'original', cropped: false, fileName: '附件.pdf',
      }) })
      const root = document.createElement('div')
      document.body.append(root)
      root.innerHTML = rewriteProtectedMediaHtml(markup, { scope, resolveKey })
      const before = root.firstElementChild.src
      await hydrateProtectedMedia(root, { scope, resolve })
      const url = root.firstElementChild.href
      const same = rewriteProtectedMediaHtml(markup, { scope, resolveKey })
      const other = rewriteProtectedMediaHtml(markup, { scope: foreign, resolveKey })
      let payload
      window.addEventListener(RESOURCE_PREVIEW_EVENT, event => { payload = event.detail; event.preventDefault() }, { once: true })
      root.firstElementChild.click()
      const preview = [payload.scope === scope, payload.file.fileName, payload.file.blobURL === url, !!payload.lease]
      releaseProtectedMediaRoot(root)
      const kept = await fetch(url).then(r => r.text())
      payload.lease.release()
      const idleRewrite = rewriteProtectedMediaHtml(markup, { scope, resolveKey })
      const revoked = await fetch(url).then(() => false, () => true)
      controller.abort()
      sharedMediaPool.disposeAll(foreign)
      root.remove()
      return [before.startsWith('data:image/gif'), same.includes(url), same.includes('protected-resource-card'), other.includes(url), preview, kept, idleRewrite.includes(url), revoked]
    })
    assert.deepEqual(result, [true, true, true, false, [true, '附件.pdf', true, true], 'document', false, true])
  })

  await t.test('卡片离屏且闲置过期后 acquireProtectedViewerUrl 兜底重取', async () => {
    const result = await page.evaluate(async () => {
      const { acquireProtectedViewerUrl, sharedMediaPool } = window.mediaKit
      const controller = new AbortController()
      const { signal: scope } = controller
      let count = 0
      let cardUrl
      const read = async () => ({ blob: new Blob([`image ${++count}`], { type: 'image/png' }), variant: 'original', cropped: false })
      const card = await new Promise(ready => {
        const lease = sharedMediaPool.retainUrl(scope, 'image', { read, onUpdate: value => {
          if (value) { cardUrl = value.url; ready(lease) }
        } })
      })
      const nativeTimeout = window.setTimeout
      window.setTimeout = (callback, wait, ...args) => nativeTimeout(callback, wait === 30_000 ? 0 : wait, ...args)
      try {
        card.release()
      } finally {
        window.setTimeout = nativeTimeout
      }
      await new Promise(ready => setTimeout(ready, 0))
      const expired = !sharedMediaPool.peekBlob(scope, 'image')
      const revoked = []
      const viewer = await acquireProtectedViewerUrl(scope, { blobUrl: cardUrl, resourceKey: 'image', read, onRevoke: () => revoked.push(true) })
      const second = await acquireProtectedViewerUrl(scope, { blobUrl: viewer.url, resourceKey: 'image', read, onRevoke: () => revoked.push(true) })
      viewer.lease.release()
      const bytes = await fetch(second.url).then(r => r.text())
      controller.abort()
      return [expired, count, viewer.url !== cardUrl, viewer.url === second.url, bytes, revoked.length]
    })
    assert.deepEqual(result, [true, 2, true, true, 'image 2', 1])
  })
})
